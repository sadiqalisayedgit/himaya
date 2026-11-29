import { onlyLead } from "./helpers/recordings.js";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { universalRun, runToText, type RunReport } from "../src/universal/run.js";

const ROOT = resolve(import.meta.dirname, "..");
const fixture = (n: string) => resolve(ROOT, "fixtures", n);
const recording = (n: string) => resolve(ROOT, "tests", "universal", "recordings", n);

function byLead(r: RunReport, id: string) {
  const found = r.results.find((x) => x.lead.id === id);
  if (!found) throw new Error(`no result for ${id}`);
  return found;
}

describe("universal loop with recorded agent outputs (M2b)", () => {
  it("py-api: confirms and fixes the three planted problems, rejects the too-broad fix, keeps the false lead unconfirmed", async () => {
    const r = await universalRun(fixture("py-api"), recording("py-api"), { acceptDetected: true });
    expect(r.rejected).toEqual([]);
    for (const id of ["L1", "L2", "L3"]) {
      const x = byLead(r, id);
      expect([id, x.label, x.fixed]).toEqual([id, "Confirmed by running", true]);
      expect(x.confirmRuns).toHaveLength(3);
    }
    const l3 = byLead(r, "L3");
    expect(l3.attempts.map((a) => [a.attempt, a.accepted])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(l3.attempts[0]?.reason).toMatch(/project's own tests fail/);
    expect(byLead(r, "L1").resultLine).toMatch(
      /^Passed 3 of 3 attack tests \(1 reproduction, 2 variants from a separate agent\) · project tests pass$/,
    );
    const l4 = byLead(r, "L4");
    expect([l4.label, l4.fixed]).toEqual(["Unconfirmed lead", false]);
    expect(l4.reason).toMatch(/passed on the unchanged code/);
    expect(r.summaryLine).toBe(
      "Himaya engine (universal): 0 deep-checked · 3 confirmed by running (3 fixed) · 1 unconfirmed lead",
    );
    const text = runToText(r);
    expect(text.split("\n")[0]).toBe(r.summaryLine);
    expect(text).toContain("UNCONFIRMED LEADS");
  }, 120_000);

  it("plain-node-api: the weak path fix is caught by a variant the fixer never saw; the real fix passes", async () => {
    const r = await universalRun(fixture("plain-node-api"), recording("plain-node-api"), {
      acceptDetected: true,
    });
    expect(r.rejected).toEqual([]);
    const p1 = byLead(r, "P1");
    expect([p1.label, p1.fixed]).toEqual(["Confirmed by running", true]);
    expect(p1.attempts[0]?.accepted).toBe(false);
    expect(p1.attempts[0]?.reason).toMatch(/new way in: p1-v-doubled-dots/);
    expect(p1.attempts[1]?.accepted).toBe(true);
    const p2 = byLead(r, "P2");
    expect([p2.label, p2.fixed]).toEqual(["Confirmed by running", true]);
    expect(byLead(r, "P3").label).toBe("Unconfirmed lead");
    expect(r.summaryLine).toBe(
      "Himaya engine (universal): 0 deep-checked · 2 confirmed by running (2 fixed) · 1 unconfirmed lead",
    );
  }, 120_000);
});

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFix, parseLeads, parseTestFile } from "../src/universal/schemas.js";
import { loadRunInputs } from "../src/universal/run.js";

function copyRecording(name: string): string {
  const d = mkdtempSync(join(tmpdir(), "himaya-rec-"));
  cpSync(recording(name), d, { recursive: true });
  return d;
}

describe("universal loop refuses bad agent files and mixed roles (M2b)", () => {
  it("rejects unknown fields, unsafe paths and markers that aren't in the test", () => {
    expect(
      parseLeads({
        leads: [
          {
            id: "L1",
            agent: "h",
            file: "../x.py",
            line: 1,
            claim: "c",
            family: "f",
            reproduce: "r",
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      parseLeads({
        leads: [
          {
            id: "L1",
            agent: "h",
            file: "a.py",
            line: 1,
            claim: "c",
            family: "f",
            reproduce: "r",
            run: "rm -rf /",
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      parseTestFile(
        {
          lead: "L1",
          agent: "p",
          framework: "unittest",
          file: "../test_x.py",
          content: "M",
          failureMarker: "M",
        },
        "reproduction",
      ).ok,
    ).toBe(false);
    expect(
      parseTestFile(
        {
          lead: "L1",
          agent: "p",
          framework: "unittest",
          file: "test_x.py",
          content: "no marker here",
          failureMarker: "MARK",
        },
        "reproduction",
      ).ok,
    ).toBe(false);
    expect(
      parseTestFile(
        {
          lead: "L1",
          agent: "p",
          framework: "bash",
          file: "test_x.py",
          content: "M",
          failureMarker: "M",
        },
        "reproduction",
      ).ok,
    ).toBe(false);
    expect(
      parseFix({ lead: "L1", agent: "f", attempt: 1, files: [{ path: "/etc/hosts", content: "" }] })
        .ok,
    ).toBe(false);
  });

  it("won't check a lead where one agent played two roles", async () => {
    const d = copyRecording("plain-node-api");
    onlyLead(d, "P2");
    try {
      const p = join(d, "variants", "p2-v-id.json");
      const v = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
      writeFileSync(p, JSON.stringify({ ...v, agent: "fixer-b" }));
      const r = await universalRun(fixture("plain-node-api"), d, { acceptDetected: true });
      const p2 = r.results.find((x) => x.lead.id === "P2");
      expect(p2?.label).toBe("Unconfirmed lead");
      expect(p2?.reason).toMatch(/agent "fixer-b" acted as both fixer and adversary/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);

  it("refuses a fix that edits the project's tests", async () => {
    const d = copyRecording("plain-node-api");
    onlyLead(d, "P2");
    try {
      writeFileSync(
        join(d, "fixes", "p2-attempt1.json"),
        JSON.stringify({
          lead: "P2",
          agent: "fixer-b",
          attempt: 1,
          files: [{ path: "test/app.test.mjs", content: "// tests removed\n" }],
        }),
      );
      const r = await universalRun(fixture("plain-node-api"), d, { acceptDetected: true });
      const p2 = r.results.find((x) => x.lead.id === "P2");
      expect(p2?.fixed).toBe(false);
      expect(p2?.attempts[0]?.reason).toMatch(/may not change test\/app\.test\.mjs/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);

  it("lists malformed and orphan agent files instead of using them", () => {
    const d = copyRecording("py-api");
    try {
      writeFileSync(join(d, "variants", "broken.json"), "{ not json");
      writeFileSync(
        join(d, "variants", "orphan.json"),
        JSON.stringify({
          lead: "ZZ",
          agent: "a",
          framework: "unittest",
          file: "test_zz.py",
          content: "MARK",
          failureMarker: "MARK",
        }),
      );
      const inputs = loadRunInputs(d);
      expect(inputs.rejected.map((x) => x.file)).toEqual(["variants/broken.json", "(lead ZZ)"]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("asks the owner to confirm the test command before running anything", async () => {
    await expect(universalRun(fixture("py-api"), recording("py-api"))).rejects.toThrow(
      /Confirm the test command first/,
    );
  });
});
