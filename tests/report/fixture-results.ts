/**
 * M8's Done when, on the full scans the promise tests already make (tests/promises), so the two
 * costly fixture scans run once: vulnerable-store's Fix now and Next up, secure-store's clean
 * result, SARIF validation and the deployment gate's levels.
 */
import { describe, expect, it } from "vitest";
import type { ScanResult } from "../../src/engine/scan.js";
import { toTerminal } from "../../src/report/terminal.js";
import { toSarif } from "../../src/report/sarif.js";
import { toJson } from "../../src/report/json.js";
import { gate } from "../../src/report/gate.js";
import { finding, validateSarif } from "../helpers/report.js";

export function fixtureResultTests(run: (name: string) => ScanResult): void {
  describe("M8 done-when: ranking and reports on the fixtures", () => {
    it("vulnerable-store: DATA-01, SEC-03 and PAY-01 in Fix now (they break confirmed promises), unanswered database rules as questions, code findings worth a look", () => {
      const r = run("vulnerable-store");
      expect(r.ranked.fixNow.map((i) => [i.checkId, i.score, i.breaksPromise])).toEqual([
        ["DATA-01", 150, true],
        ["SEC-03", 150, true],
        ["PAY-01", 150, true],
      ]);
      // If a fixture change alters these lists, update them here and record why in DECISIONS.md.
      expect(r.ranked.needsAnswer.map((i) => [i.checkId, i.score])).toEqual([
        ["DATA-02", 150],
        ["DATA-04", 105],
        ["DATA-03", 90],
      ]);
      expect(r.ranked.worthALook.map((i) => [i.checkId, i.score])).toEqual([
        ["PAY-02", 150],
        ["AI-05", 150],
        ["INJ-01", 150],
        ["ACCESS-02", 105],
        ["AI-03", 90],
      ]);
      // Facts past the first three wait under Later but keep their bucket (the gate counts them).
      const laterFix = r.ranked.later.filter((i) => i.bucket === "fix-now" && i.score >= 40);
      expect(laterFix.map((i) => i.checkId)).toEqual([
        "SEC-01",
        "SEC-02",
        "AGENT-01",
        "DEPS-04",
        "DEPS-02",
        "AGENT-02",
      ]);
      expect(laterFix[0]?.breaksPromise).toBe(true);
      const lines = toTerminal(r).split("\n");
      const fixAt = lines.indexOf("FIX NOW (found by the engine)");
      const askAt = lines.indexOf("NEEDS YOUR ANSWER");
      const worthAt = lines.indexOf("WORTH A LOOK (top 5 by risk)");
      // Labelled uncertain, with how often these are real, and sorted riskiest first.
      expect(lines[worthAt + 1]).toMatch(/a little under half of these turned out to be real/);
      const scores = r.ranked.worthALook.map((i) => i.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
      expect(fixAt).toBeGreaterThan(0);
      expect(askAt).toBeGreaterThan(fixAt);
      expect(worthAt).toBeGreaterThan(askAt);
      expect(lines.slice(fixAt, askAt).filter((l) => /^\d\. /.test(l))).toHaveLength(3);
      // Each question ends "Is that intended?" and says how to answer it.
      const questions = lines.slice(askAt, worthAt).filter((l) => /^\d\. /.test(l));
      expect(questions).toHaveLength(3);
      for (const q of questions) expect(q).toMatch(/Is that intended\?$/);
      expect(lines.slice(askAt, worthAt).filter((l) => l.includes("himaya answer "))).toHaveLength(
        3,
      );
      // Each Worth a look item says why it isn't Fix now.
      const worth = lines.slice(worthAt);
      expect(worth.filter((l) => l.includes("Why it isn't Fix now:")).length).toBe(5);
      // JSON says which bucket every item is in, those past a limit included.
      const json = JSON.parse(toJson(r)) as { later: { bucket: string }[] };
      expect(json.later.filter((i) => i.bucket === "fix-now").length).toBe(
        r.ranked.later.filter((i) => i.bucket === "fix-now").length,
      );
      // Nothing is called proven.
      expect(lines.some((l) => /\bproven\b|\bproved\b/i.test(l))).toBe(false);
    });

    it("secure-store: nothing in Fix now, Needs your answer or Worth a look", () => {
      const r = run("secure-store");
      expect(r.ranked.fixNow).toEqual([]);
      expect(r.ranked.needsAnswer).toEqual([]);
      expect(r.ranked.worthALook).toEqual([]);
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
      for (const level of ["fix-now", "worth-a-look", "next-up", "any"] as const) {
        expect(gate(v, level).blocked, level).toBe(true);
        expect(gate(s, level).blocked, level).toBe(false);
      }
      // Every engine-found item counts, not only the three shown, and unanswered questions block.
      expect(gate(v, "fix-now").message).toMatch(/9 Fix now items exist/);
      expect(gate(v, "fix-now").message).toMatch(/4 questions need your answer/);
      const only = (
        ranked: Partial<ScanResult["ranked"]>,
        extra: Partial<ScanResult> = {},
      ): ScanResult => ({
        ...s,
        ranked: {
          fixNow: [],
          needsAnswer: [],
          worthALook: [],
          later: [],
          ignored: [],
          ...ranked,
        },
        ...extra,
      });
      const low = v.ranked.later.filter((i) => i.score < 40);
      const later = only({ later: low.slice(0, 1) });
      expect(gate(later, "fix-now").blocked).toBe(false);
      expect(gate(later, "worth-a-look").blocked).toBe(false);
      expect(gate(later, "any").blocked).toBe(true);
      // Worth a look below critical level blocks only at worth-a-look (or its old name next-up).
      const worth = only({ worthALook: v.ranked.worthALook.filter((i) => i.score < 100) });
      expect(worth.ranked.worthALook.length).toBeGreaterThan(0);
      expect(gate(worth, "fix-now").blocked).toBe(false);
      expect(gate(worth, "worth-a-look").blocked).toBe(true);
      expect(gate(worth, "next-up").blocked).toBe(true);
      // Critical-level code findings (score 100 or more) still block at fix-now, as before.
      const critical = only({ worthALook: v.ranked.worthALook.filter((i) => i.score >= 100) });
      expect(gate(critical, "fix-now").message).toMatch(/critical-level Worth a look/);
      // An unanswered question blocks at fix-now: moving it out of Fix now lets nothing through.
      const ask = only({ needsAnswer: v.ranked.needsAnswer.slice(0, 1) });
      expect(gate(ask, "fix-now").blocked).toBe(true);
      // A fact past the first three, listed under Later, still blocks at fix-now.
      const overflow = only({
        later: v.ranked.later.filter((i) => i.bucket === "fix-now" && i.score >= 40).slice(-1),
      });
      expect(gate(overflow, "fix-now").blocked).toBe(true);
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
      for (const kind of ["time-limit", "schema-failed", "schema-incomplete", "file-limit"])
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
