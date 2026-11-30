/**
 * M8's Done when, on the full scans the promise tests already make (tests/promises), so the two
 * costly fixture scans run once: vulnerable-store's Fix now and Next up, secure-store's clean
 * result, SARIF validation and the deployment gate's levels.
 */
import { describe, expect, it } from "vitest";
import type { ScanResult } from "../../src/engine/scan.js";
import { toTerminal } from "../../src/report/terminal.js";
import { toSarif } from "../../src/report/sarif.js";
import { gate } from "../../src/report/gate.js";
import { finding, validateSarif } from "../helpers/report.js";

export function fixtureResultTests(run: (name: string) => ScanResult): void {
  describe("M8 done-when: ranking and reports on the fixtures", () => {
    it("vulnerable-store: exactly DATA-01, SEC-03 and PAY-01 in Fix now, then every other critical-level item in Next up", () => {
      const r = run("vulnerable-store");
      expect(r.ranked.fixNow.map((i) => [i.checkId, i.score, i.breaksPromise])).toEqual([
        ["DATA-01", 150, true],
        ["SEC-03", 150, true],
        ["PAY-01", 150, true],
      ]);
      // Every other critical-level item (score 100 or more), in rank order. If a fixture change
      // alters this list, update it here and record why in DECISIONS.md.
      expect(r.ranked.nextUp.map((i) => [i.checkId, i.score])).toEqual([
        ["SEC-01", 150],
        ["DATA-02", 150],
        ["PAY-02", 150],
        ["AI-05", 150],
        ["INJ-01", 150],
        ["DATA-04", 105],
        ["SEC-02", 105],
        // From the planted MCP config, copied into place for the test.
        ["AGENT-01", 105],
        ["DEPS-04", 105],
        ["ACCESS-02", 105],
        ["DEPS-02", 100],
      ]);
      expect(r.ranked.later.every((i) => i.score < 100)).toBe(true);
      // Promises first on ties: SEC-01 also scores 150 and breaks no-secrets, but sits after
      // the three in the harm order.
      expect(r.ranked.nextUp[0]?.breaksPromise).toBe(true);
      const lines = toTerminal(r).split("\n");
      const fixAt = lines.indexOf("FIX NOW");
      const nextAt = lines.findIndex((l) => l.startsWith(`NEXT UP (${r.ranked.nextUp.length}) `));
      expect(fixAt).toBeGreaterThan(0);
      expect(nextAt).toBeGreaterThan(fixAt);
      expect(lines.slice(fixAt, nextAt).filter((l) => /^\d\. /.test(l))).toHaveLength(3);
      // Next up comes straight after the Fix now items, and names each one.
      expect(lines[nextAt - 1]).toBe("");
      for (const i of r.ranked.nextUp)
        expect(lines[nextAt]).toContain(i.findings[0]?.title ?? "missing");
    });

    it("secure-store: zero Fix now and zero Next up", () => {
      const r = run("secure-store");
      expect(r.ranked.fixNow).toEqual([]);
      expect(r.ranked.nextUp).toEqual([]);
    });

    it("SARIF for both fixtures validates against the 2.1.0 schema", () => {
      for (const name of ["vulnerable-store", "secure-store"]) {
        const sarif = JSON.parse(toSarif(run(name), "0.0.0")) as unknown;
        const ok = validateSarif(sarif);
        expect(ok ? [] : validateSarif.errors, name).toEqual([]);
      }
      const sarif = JSON.parse(toSarif(run("vulnerable-store"), "0.0.0")) as {
        runs: {
          results: { ruleId: string; level: string; properties: { himayaGroup: string } }[];
        }[];
      };
      const results = sarif.runs[0]?.results ?? [];
      expect(results.length).toBe(run("vulnerable-store").findings.length);
      expect(results.slice(0, 3).map((x) => x.ruleId)).toEqual(["DATA-01", "SEC-03", "PAY-01"]);
      expect(
        results
          .filter((x) => x.properties.himayaGroup === "fix-now")
          .every((x) => x.level === "error"),
      ).toBe(true);
    });

    it("--fail-on: each level blocks only on what it names, and a broken promise counts as Fix now", () => {
      const v = run("vulnerable-store");
      const s = run("secure-store");
      for (const level of ["fix-now", "next-up", "any"] as const) {
        expect(gate(v, level).blocked, level).toBe(true);
        expect(gate(s, level).blocked, level).toBe(false);
      }
      expect(gate(v, "fix-now").message).toMatch(/3 Fix now items exist/);
      const only = (
        ranked: Partial<ScanResult["ranked"]>,
        extra: Partial<ScanResult> = {},
      ): ScanResult => ({
        ...s,
        ranked: { fixNow: [], nextUp: [], later: [], ignored: [], ...ranked },
        ...extra,
      });
      const later = only({ later: v.ranked.later.slice(0, 1) });
      expect(gate(later, "fix-now").blocked).toBe(false);
      expect(gate(later, "next-up").blocked).toBe(false);
      expect(gate(later, "any").blocked).toBe(true);
      const next = only({ nextUp: v.ranked.nextUp.slice(0, 1) });
      expect(gate(next, "fix-now").blocked).toBe(false);
      expect(gate(next, "next-up").blocked).toBe(true);
      // A broken promise whose item isn't in Fix now still blocks fix-now.
      const promise = s.promises[0];
      if (!promise) throw new Error("secure-store has promises");
      const broken = only({}, { promises: [{ ...promise, status: "broken" }] });
      const brokenGate = gate(broken, "fix-now");
      expect(brokenGate.blocked).toBe(true);
      expect(brokenGate.message).toMatch(/1 promise is broken/);
      // Ignored findings don't block.
      expect(
        gate(
          only({
            ignored: [
              {
                finding: finding({ checkId: "SEC-01" }),
                reason: "r",
                entry: { check: "SEC-01", reason: "r" },
              },
            ],
          }),
          "any",
        ).blocked,
      ).toBe(false);
      // An ignore that isn't on the default branch yet doesn't let a finding through.
      const branchIgnore = only({
        ignored: [
          {
            finding: finding({ checkId: "SEC-01" }),
            reason: "r",
            entry: { check: "SEC-01", reason: "r" },
            newOnBranch: true,
          },
        ],
      });
      expect(gate(branchIgnore, "fix-now").message).toMatch(
        /1 finding is ignored only on this branch/,
      );
      // Anything that left part of the project unchecked blocks: the gate fails closed.
      for (const kind of ["time-limit", "schema-failed", "file-limit"])
        expect(gate(only({}, { notes: [{ kind, message: "x" }] }), "fix-now").blocked, kind).toBe(
          true,
        );
      expect(
        gate(only({}, { notes: [{ kind: "file-too-large", message: "x" }] }), "any").blocked,
      ).toBe(false);
      const incomplete = only(
        {},
        { notes: [{ kind: "check-error", message: "DATA-01 couldn't finish" }] },
      );
      expect(gate(incomplete, "fix-now").message).toMatch(
        /part of the project couldn't be checked/,
      );
      // With --checks, the verdict says it covers only those checks.
      expect(
        gate(only({}, { checksRequested: ["SEC-02"], checksRun: ["SEC-02"] }), "any").message,
      ).toMatch(/Only 1 check ran \(--checks\)/);
    });
  });
}
