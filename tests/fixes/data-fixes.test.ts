/**
 * M9 end-to-end fix tests for the database checks: plan, patch, apply, verify on a copy of the
 * fixture, and the check no longer fires.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { expectPassed, fixEndToEnd } from "../helpers/fixes.js";
import { liveSnapshots } from "../../src/diff/snapshot.js";
import { releaseBaseTree } from "../../src/proofs/engine.js";
import { liveHarnessDirs } from "../../src/proofs/harness/run.js";

describe("database fixes on vulnerable-store", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("vulnerable-store");
  });
  afterAll(() => fx.cleanup());

  // DATA-01 runs once, below, with its proof checked in detail.
  it.each(["DATA-02", "DATA-03", "DATA-04", "DATA-05", "DATA-06"])(
    "%s: the patch passes verify and the check no longer fires",
    async (check) => {
      const r = await fixEndToEnd(fx.dir, check);
      expectPassed(r);
    },
    60_000,
  );

  it("DATA-01: the patch passes verify, its proof names five core attacks and the owner's own use, and leaves no folder behind", async () => {
    const r = await fixEndToEnd(fx.dir, "DATA-01");
    expectPassed(r);
    await releaseBaseTree();
    expect(liveSnapshots()).toEqual([]);
    expect(liveHarnessDirs()).toEqual([]);
    expect(r.core.map((c) => c.name)).toEqual([
      "another signed-in customer could read a customer's orders",
      "a visitor who isn't signed in could read a customer's orders",
      "another signed-in customer could change a customer's orders",
      "another signed-in customer could delete a customer's orders",
      "a visitor who isn't signed in could change a customer's orders",
    ]);
    expect(r.heldOut).toHaveLength(3);
    expect(r.legit.map((l) => l.name)).toEqual([
      "a customer can read their own orders",
      "a customer can change their own orders",
    ]);
  }, 60_000);
});

describe("database fixes on social-app", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("social-app");
  });
  afterAll(() => fx.cleanup());

  it("DATA-07: a private channel with member-only rules passes verify", async () => {
    expectPassed(await fixEndToEnd(fx.dir, "DATA-07"));
  }, 60_000);
});
