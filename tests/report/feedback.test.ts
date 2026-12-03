/**
 * `himaya feedback`: the preview feedback sheet holds counts, check IDs and catalogue titles only.
 * Nothing from the project (file names, paths, lines, evidence, table names) may appear in it, and
 * nothing is sent anywhere.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { feedbackSheet } from "../../src/cli/feedback.js";
import { main } from "../../src/cli/main.js";
import { CHECKS } from "../../src/engine/checks-list.js";

describe("himaya feedback", () => {
  let fx: TempFixture;
  let r: ScanResult;
  let sheet: string;
  beforeAll(async () => {
    fx = tempFixture("vulnerable-store");
    r = await scan(fx.dir, { online: false });
    sheet = feedbackSheet(r);
  }, 120_000);
  afterAll(() => fx.cleanup());

  it("numbers every shown Fix now item and question, with counts that match the scan", () => {
    expect(r.ranked.fixNow.length).toBeGreaterThan(0);
    expect(sheet).toContain(
      `Counts: ${r.ranked.fixNow.length} fix now · ${r.ranked.needsAnswer.length} need your answer · ${r.ranked.worthALook.length} worth a look · ${r.ranked.later.length} later`,
    );
    r.ranked.fixNow.forEach((item, i) => {
      const title = CHECKS.find((c) => c.id === item.checkId)?.title ?? "";
      expect(sheet).toContain(`FN${i + 1} · ${item.checkId} · ${title}`);
    });
    expect(sheet).not.toContain(`FN${r.ranked.fixNow.length + 1} ·`);
    r.ranked.needsAnswer.forEach((item, i) => expect(sheet).toContain(`Q${i + 1} · `));
    expect(sheet).toContain("Nothing has been sent anywhere.");
    expect(sheet).toMatch(/template=whole-scan\.yml/);
    expect(sheet).toMatch(/template=fix-now\.yml/);
    expect(sheet).toMatch(/template=question\.yml/);
    expect(sheet).toMatch(/template=missed-problem\.yml/);
  });

  it("holds nothing from the project: no file names, paths, lines or evidence", () => {
    expect(sheet).not.toContain(fx.dir);
    for (const f of r.findings) {
      const file = f.location.file;
      expect(sheet, file).not.toContain(file);
      const base = file.split("/").pop() ?? file;
      // Short generic names ("index.ts") could collide with words; longer ones must never appear.
      if (base.length > 8) expect(sheet, base).not.toContain(base);
      const ev = f.evidence?.text ?? "";
      if (ev.length > 12) expect(sheet, f.id).not.toContain(ev);
      expect(sheet).not.toContain(f.explanation);
    }
    // No file:line references of any kind.
    expect(sheet).not.toMatch(/\.\w{1,5}:\d+/);
  });

  it("names a promise or hunt rule only as PROMISE, never by its own name", () => {
    const first = r.ranked.fixNow[0];
    expect(first).toBeDefined();
    if (!first) return;
    const fake: ScanResult = {
      ...r,
      ranked: {
        ...r.ranked,
        fixNow: [{ ...first, checkId: "PROMISE:orders-private" }],
        needsAnswer: [{ ...first, checkId: "hunt:refunds-owner-only" }],
      },
    };
    const s = feedbackSheet(fake);
    expect(s).toContain("FN1 · PROMISE");
    expect(s).toContain("Q1 · PROMISE");
    expect(s).not.toContain("orders-private");
    expect(s).not.toContain("refunds-owner-only");
    // The fixture's own promise names never appear in the real sheet either.
    for (const name of ["orders-private", "no-secrets", "fair-price"])
      expect(sheet).not.toContain(name);
  });

  it("the command prints the sheet and refuses unknown options", async () => {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((s) => (out.push(String(s)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((s) => (err.push(String(s)), true));
    try {
      expect(await main(["feedback", fx.dir])).toBe(0);
      expect(out.join("")).toContain("# Himaya preview: feedback sheet");
      expect(await main(["feedback", fx.dir, "--send"])).toBe(2);
      expect(err.join("")).toContain("Unknown option --send");
    } finally {
      vi.restoreAllMocks();
    }
  }, 120_000);
});
