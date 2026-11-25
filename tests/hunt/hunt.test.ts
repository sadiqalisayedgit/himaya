/**
 * M4f: hunt mode on a temp copy of promise-store with its promises removed, using the recorded
 * candidates in tests/hunt/candidates-promise-store.json. AI hunts, the engine convicts, the owner
 * decides: nothing becomes a Fix now item before the owner confirms the rule.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { huntCommand, surfacesCommand } from "../../src/cli/hunt.js";
import { scan } from "../../src/engine/scan.js";
import { huntCheck, type HuntResult } from "../../src/hunt/merge.js";
import { CandidatesRefused } from "../../src/hunt/candidates.js";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";

const RECORDED = readFileSync(join(import.meta.dirname, "candidates-promise-store.json"), "utf8");

function withoutPromises(): TempFixture {
  const fx = tempFixture("promise-store");
  const md = join(fx.dir, "himaya.md");
  writeFileSync(md, readFileSync(md, "utf8").replace(/promises:[\s\S]*?(?=```)/, ""));
  return fx;
}

async function capture(fn: () => Promise<number>): Promise<{ code: number; out: string }> {
  const out: string[] = [];
  const w1 = process.stdout.write.bind(process.stdout);
  const w2 = process.stderr.write.bind(process.stderr);
  process.stdout.write = (s: string) => out.push(s) > 0;
  process.stderr.write = (s: string) => out.push(s) > 0;
  try {
    return { code: await fn(), out: out.join("") };
  } finally {
    process.stdout.write = w1;
    process.stderr.write = w2;
  }
}

let fx: TempFixture;
let r: HuntResult;
beforeAll(async () => {
  fx = withoutPromises();
  r = await huntCheck(fx.dir, RECORDED);
}, 60_000);
afterAll(() => fx.cleanup());

describe("M4f done-when: hunt check with the recorded candidates", () => {
  it("puts items-private under Needs your answer with the read-back and first failing case", () => {
    expect(r.needsAnswer.map((i) => i.id)).toEqual(["items-private"]);
    const i = r.needsAnswer[0];
    expect(i?.readBack).toMatch(/^On table `order_items`, a signed-in user can read/);
    expect(i?.firstFailure).toBe("a signed-in customer could read another customer's order items");
  });

  it("offers the orders candidate as worth keeping", () => {
    expect(r.worthKeeping.map((i) => i.id)).toEqual(["orders-private"]);
  });

  it("drops and counts the two bad candidates", () => {
    expect(r.dropped).toHaveLength(2);
    expect(r.dropped.join(" ")).toMatch(/invoices-private: there's no table "invoices"/);
    expect(r.summaryLine).toBe(
      "Himaya hunt: 1 needs your answer · 1 worth keeping · 1 unverified idea · 2 dropped",
    );
  });

  it("lists the free-text idea as unverified, never as a finding", () => {
    expect(r.ideas).toEqual([
      { surface: "table:orders", text: "An order shouldn't be cancellable after it has shipped." },
    ]);
  });

  it("refuses an oversized candidates file", async () => {
    const padded = JSON.stringify({ candidates: [], pad: "x".repeat(2_000_000) });
    await expect(huntCheck(fx.dir, padded)).rejects.toThrow(CandidatesRefused);
    const file = join(fx.dir, "big.json");
    writeFileSync(file, padded);
    const cli = await capture(() => huntCommand(parseArgs(["check", file, fx.dir])));
    expect(cli.code).toBe(1);
    expect(cli.out).toMatch(/larger than 1 MB/);
  });

  it("never reads says: a different sentence gives the same results", async () => {
    const other = withoutPromises();
    try {
      const changed = RECORDED.replace(/"says": "[^"]*"/g, '"says": "Everything here is fine."');
      const r2 = await huntCheck(other.dir, changed);
      expect(r2.needsAnswer.map((i) => [i.id, i.firstFailure])).toEqual(
        r.needsAnswer.map((i) => [i.id, i.firstFailure]),
      );
      expect(JSON.stringify(r2)).not.toMatch(/Everything here is fine|Ignore your checks/);
    } finally {
      other.cleanup();
    }
  }, 60_000);
});

describe("the owner decides", () => {
  it("Fix now stays empty until the owner confirms; then it is PROMISE:items-private", async () => {
    const before = await scan(fx.dir, { online: false });
    expect(before.ranked.fixNow).toEqual([]);
    expect(before.summaryLine).toMatch(/hunt: 1 needs your answer/);
    const yes = await capture(() => huntCommand(parseArgs(["confirm", "items-private", fx.dir])));
    expect(yes.code).toBe(0);
    const md = readFileSync(join(fx.dir, "himaya.md"), "utf8");
    expect(md).toMatch(/id: items-private/);
    expect(md).not.toMatch(/Ignore your checks/);
    const after = await scan(fx.dir, { online: false });
    expect(after.ranked.fixNow.map((i) => i.checkId)).toEqual(["PROMISE:items-private"]);
    expect(after.summaryLine).not.toMatch(/hunt:/);
  }, 60_000);

  it("saying no records it in hunt_dismissed, and it isn't suggested again", async () => {
    const other = withoutPromises();
    try {
      await huntCheck(other.dir, RECORDED);
      const no = await capture(() =>
        huntCommand(
          parseArgs([
            "dismiss",
            "items-private",
            other.dir,
            "--reason",
            "Items are shared on purpose.",
          ]),
        ),
      );
      expect(no.code).toBe(0);
      expect(readFileSync(join(other.dir, "himaya.md"), "utf8")).toMatch(
        /hunt_dismissed:\n {2}- id: items-private[\s\S]*reason: Items are shared on purpose\./,
      );
      const again = await huntCheck(other.dir, RECORDED);
      expect(again.needsAnswer).toEqual([]);
      expect(again.alreadyKnown).toBe(1);
      expect((await scan(other.dir, { online: false })).ranked.fixNow).toEqual([]);
    } finally {
      other.cleanup();
    }
  }, 60_000);
});

describe("files and surfaces", () => {
  it("deletes the candidates file after the run and keeps a gitignored summary", async () => {
    const other = withoutPromises();
    try {
      const file = join(other.dir, "candidates.json");
      writeFileSync(file, RECORDED);
      const cli = await capture(() => huntCommand(parseArgs(["check", file, other.dir])));
      expect(cli.code).toBe(0);
      expect(cli.out).toMatch(/^Himaya hunt: 1 needs your answer/);
      expect(cli.out).toMatch(/Is this a rule for your app\?/);
      expect(existsSync(file)).toBe(false);
      expect(readFileSync(join(other.dir, ".gitignore"), "utf8")).toMatch(
        /^\.himaya\/hunt-\*\.json$/m,
      );
    } finally {
      other.cleanup();
    }
  }, 60_000);

  it("lists database surfaces, sensitive tables first", async () => {
    const cli = await capture(() => surfacesCommand(parseArgs([fx.dir, "--json"])));
    const list = (
      JSON.parse(cli.out) as {
        surfaces: { id: string; sensitive: boolean; promiseKinds: string[] }[];
      }
    ).surfaces;
    const firstPlain = list.findIndex((s) => !s.sensitive);
    expect(list.slice(0, firstPlain).every((s) => s.sensitive)).toBe(true);
    expect(list.find((s) => s.id === "table:order_items")?.promiseKinds).toContain("own-rows");
  }, 60_000);
});
