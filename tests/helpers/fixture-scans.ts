/**
 * One full scan per fixture per test process, shared by the check test files (they share
 * processes: vitest's `isolate: false`). Loading a fixture's database dominates a scan's cost, so a
 * scan with every check costs about the same as one with a few, and reusing it keeps the suite
 * inside its two-minute budget. Tests filter the findings to the checks they cover.
 */
import { scan } from "../../src/engine/scan.js";
import { CHECK_IDS } from "../../src/engine/checks-list.js";
import type { Finding } from "../../src/engine/finding.js";
import { tempFixture } from "./fixture.js";

const scans = new Map<string, Promise<Finding[]>>();

/** Every finding a full scan reports on `name` (no promises, no network). */
export function fixtureFindings(name: string): Promise<Finding[]> {
  let p = scans.get(name);
  if (!p) {
    p = (async () => {
      const fx = tempFixture(name, { git: false });
      try {
        // Naming every check keeps promises out: their database grids are the costly part.
        return (await scan(fx.dir, { online: false, checks: CHECK_IDS })).findings;
      } finally {
        fx.cleanup();
      }
    })();
    scans.set(name, p);
  }
  return p;
}

/** The findings of a fixture's full scan for the listed checks only. */
export async function fixtureFor(name: string, checks: readonly string[]): Promise<Finding[]> {
  const wanted = new Set(checks);
  return (await fixtureFindings(name)).filter((f) => wanted.has(f.checkId));
}
