/**
 * `himaya threats [folder] [--json]`: the app against each threat track (ARCHITECTURE: Threat
 * tracks). `himaya catalog [--json]`: every check and track with plain descriptions and keywords,
 * for agents to map plain-English requests (ARCHITECTURE: Ask mode). Neither uses the network.
 */
import type { Args } from "./args.js";
import { scan, ScanError } from "../engine/scan.js";
import { stripControl } from "../engine/text.js";
import { loadTracks, longDate, TracksError, type LayerId } from "../threats/tracks.js";
import { evaluateTracks } from "../threats/evaluate.js";
import { threatsJson, threatsTerminal } from "../report/threats.js";
import { readRecord, testTripwires } from "../tripwires/manager.js";
import { readWatchRecord } from "../watch/manager.js";
import { shieldStatus } from "../shields/manager.js";
import { shippedShields } from "../data/shields.js";
import {
  CATALOG_TEXT,
  CHECK_KEYWORDS,
  LAYER_STATUS,
  THREATS_TEXT,
  TRACK_KEYWORDS,
} from "../copy/threats.js";
import { CHECKS } from "../engine/checks-list.js";

function badFlags(
  args: Args,
  allowed: readonly string[],
  unknown: (flag: string) => string,
): boolean {
  for (const flag of args.flags.keys())
    if (!allowed.includes(flag)) {
      process.stderr.write(unknown(stripControl(flag)) + "\n");
      return true;
    }
  return false;
}

/** Each detection or prevention layer's one-line status, worked out once per run. */
async function layerLines(
  root: string,
  guardOn: boolean,
): Promise<(layer: Exclude<LayerId, "promises">) => string> {
  const record = readRecord(root);
  let tripwires: string = LAYER_STATUS.tripwiresNone;
  if (record) {
    const cases = await testTripwires(root);
    tripwires = LAYER_STATUS.tripwires(
      record.decoys.length + record.lures.length,
      cases.every((c) => c.passed),
    );
  }
  const shields = await shieldStatus(root, shippedShields());
  const count = (state: string) => shields.filter((s) => s.state === state).length;
  const shieldLine = shields.length
    ? LAYER_STATUS.shields(
        count("active"),
        count("available") + count("host-only"),
        count("no-longer-needed"),
      )
    : LAYER_STATUS.shieldsNone;
  const watch = readWatchRecord(root) ? LAYER_STATUS.watchOn : LAYER_STATUS.watchOff;
  return (layer) =>
    layer === "guard"
      ? guardOn
        ? LAYER_STATUS.guardOn
        : LAYER_STATUS.guardOff
      : layer === "tripwires"
        ? tripwires
        : layer === "pattern-alerts"
          ? watch
          : shieldLine;
}

export async function threatsCommand(args: Args): Promise<number> {
  if (badFlags(args, ["json", "online"], THREATS_TEXT.unknownFlag)) return 2;
  if (args.positionals.length > 1) {
    process.stderr.write(THREATS_TEXT.extraFolder + "\n");
    return 2;
  }
  const folder = args.positionals[0] ?? ".";
  try {
    const tracks = loadTracks();
    // --online is the one network feature (DEPS-02 with the npm registry), off by default.
    const r = await scan(folder, { online: args.flags.has("online") });
    const results = evaluateTracks(r, tracks, await layerLines(r.root, r.guardOn));
    process.stdout.write(
      args.flags.has("json")
        ? threatsJson(results, tracks.reviewed) + "\n"
        : threatsTerminal(results, tracks.reviewed),
    );
    return 0;
  } catch (e) {
    if (e instanceof ScanError || e instanceof TracksError) {
      process.stderr.write(stripControl(e.message) + "\n");
      return 2;
    }
    throw e;
  }
}

/** The catalogue as data: shipped text only, nothing from any project. */
export function catalog() {
  const tracks = loadTracks();
  return {
    himaya: { format: 1 },
    reviewed: tracks.reviewed,
    tracks: tracks.tracks.map((t) => ({
      id: t.id,
      title: t.title,
      attackers: t.attackers,
      meaning: t.meaning,
      checks: t.checks,
      planned: t.planned,
      layers: t.layers,
      notYetCovered: t.gaps,
      keywords: [...new Set([...t.keywords, ...(TRACK_KEYWORDS[t.id] ?? [])])],
    })),
    checks: CHECKS.map((c) => ({
      id: c.id,
      title: c.title,
      severity: c.baseSeverity,
      pack: c.pack,
      tracks: tracks.tracks.filter((t) => t.checks.includes(c.id)).map((t) => t.id),
      says: tracks.checks[c.id]?.says ?? "",
      keywords: CHECK_KEYWORDS[c.id] ?? [],
    })),
    unverified: CATALOG_TEXT.unverified,
  };
}

export function catalogCommand(args: Args): number {
  if (badFlags(args, ["json"], CATALOG_TEXT.unknownFlag)) return 2;
  if (args.positionals.length > 0) {
    process.stderr.write(CATALOG_TEXT.extraArg + "\n");
    return 2;
  }
  try {
    const c = catalog();
    if (args.flags.has("json")) {
      process.stdout.write(JSON.stringify(c, null, 2) + "\n");
      return 0;
    }
    const lines = [CATALOG_TEXT.heading(longDate(c.reviewed)), ""];
    for (const t of c.tracks) {
      lines.push(CATALOG_TEXT.track(t.id, t.title, t.checks));
      for (const id of t.checks)
        lines.push(CATALOG_TEXT.check(id, CHECKS.find((x) => x.id === id)?.title ?? id));
    }
    lines.push("", CATALOG_TEXT.unverified, "");
    process.stdout.write(lines.join("\n"));
    return 0;
  } catch (e) {
    if (e instanceof TracksError) {
      process.stderr.write(stripControl(e.message) + "\n");
      return 2;
    }
    throw e;
  }
}
