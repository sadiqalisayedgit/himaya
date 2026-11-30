/**
 * M8b's Done when, on the full fixture scans the promise tests already make (tests/promises), so
 * the costly scans run once: vulnerable-store has every track At risk, secure-store has every
 * applicable track Defended, and the "Not yet covered" lines are THREATS.md's gaps.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ScanResult } from "../../src/engine/scan.js";
import { loadTracks } from "../../src/threats/tracks.js";
import { evaluateTracks } from "../../src/threats/evaluate.js";
import { threatsJson, threatsTerminal } from "../../src/report/threats.js";

const ROOT = resolve(import.meta.dirname, "..", "..");

/** Gap paragraphs read straight from THREATS.md, independently of the generator. */
function gapsInThreatsMd(): Map<string, string[]> {
  const md = readFileSync(resolve(ROOT, "docs", "THREATS.md"), "utf8");
  const out = new Map<string, string[]>();
  for (const s of md.split(/^## /m).slice(1)) {
    const id = /^(TT-\d{2}) · /.exec(s)?.[1];
    if (!id) continue;
    const body = s.split(/^---$/m)[0] ?? "";
    out.set(
      id,
      [...body.matchAll(/^\*\*Gaps:\*\* (.+)$/gm)].map((m) =>
        (m[1] ?? "").replace(/\*\*|`/g, "").replace(/\*/g, ""),
      ),
    );
  }
  return out;
}

export function threatResultTests(run: (name: string) => ScanResult): void {
  describe("M8b done-when: threat tracks on the fixtures", () => {
    const tracks = loadTracks();
    const layers = () => "layer";

    it("vulnerable-store: TT-01 to TT-07 are all At risk", () => {
      const results = evaluateTracks(run("vulnerable-store"), tracks, layers);
      expect(results.map((t) => [t.track.id, t.status])).toEqual(
        ["TT-01", "TT-02", "TT-03", "TT-04", "TT-05", "TT-06", "TT-07"].map((id) => [
          id,
          "at-risk",
        ]),
      );
      // Each At risk track names the findings behind it.
      for (const t of results) expect(t.checks.some((c) => c.state === "found")).toBe(true);
    });

    it("secure-store: every applicable track is Defended", () => {
      const results = evaluateTracks(run("secure-store"), tracks, layers);
      const applicable = results.filter((t) => t.status !== "not-applicable");
      expect(applicable.length).toBeGreaterThan(0);
      expect(applicable.map((t) => [t.track.id, t.status])).toEqual(
        applicable.map((t) => [t.track.id, "defended"]),
      );
      // It's a full-stack shop: all seven apply.
      expect(applicable).toHaveLength(7);
      expect(threatsTerminal(results, tracks.reviewed)).toContain(
        "DEPS-02 ran offline, so it checked only advisories that have a shipped shield.",
      );
    });

    it('the "Not yet covered" lines are exactly the gaps in THREATS.md, on every track', () => {
      const gaps = gapsInThreatsMd();
      expect([...gaps.keys()]).toEqual(tracks.tracks.map((t) => t.id));
      const results = evaluateTracks(run("vulnerable-store"), tracks, layers);
      const json = JSON.parse(threatsJson(results, tracks.reviewed)) as {
        tracks: { id: string; notYetCovered: string[] }[];
      };
      const text = threatsTerminal(results, tracks.reviewed);
      for (const t of json.tracks) {
        const expected = (gaps.get(t.id) ?? []).map((g) => g.charAt(0).toUpperCase() + g.slice(1));
        expect(t.notYetCovered).toEqual(expected);
        for (const g of expected) expect(text).toContain(`  - ${g}`);
      }
      // TT-06 states no gaps in THREATS.md, so it shows none.
      expect(json.tracks.find((t) => t.id === "TT-06")?.notYetCovered).toEqual([]);
    });

    it("every finding's own tracks are tracks that map its check", () => {
      for (const name of ["vulnerable-store", "secure-store"]) {
        const r = run(name);
        for (const f of r.findings) {
          const mapped = tracks.tracks.filter((t) => t.checks.includes(f.checkId)).map((t) => t.id);
          for (const t of f.tracks)
            expect([f.checkId, mapped.includes(t)]).toEqual([f.checkId, true]);
        }
      }
    });
  });
}
