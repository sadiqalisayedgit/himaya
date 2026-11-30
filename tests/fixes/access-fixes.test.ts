/**
 * M9 end-to-end fix tests for the checks proved by running the app's own handlers (access,
 * injection, error details): plan, patch, apply, verify on a copy of each fixture.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { expectPassed, fixEndToEnd } from "../helpers/fixes.js";
import { liveSnapshots } from "../../src/diff/snapshot.js";
import { releaseBaseTree } from "../../src/proofs/engine.js";
import { liveHarnessDirs } from "../../src/proofs/harness/run.js";

describe("handler fixes on vulnerable-store", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("vulnerable-store");
  });
  afterAll(() => fx.cleanup());

  it.each(["ACCESS-01", "ACCESS-02", "ACCESS-03", "ACCESS-04", "INJ-01", "HARD-06"])(
    "%s: the patch passes verify and the check no longer fires",
    async (check) => {
      expectPassed(await fixEndToEnd(fx.dir, check));
    },
    60_000,
  );

  it("ACCESS-04's proof tries every way out of the site it names", async () => {
    const r = await fixEndToEnd(fx.dir, "ACCESS-04");
    expect(r.core.length + r.heldOut.length).toBeGreaterThanOrEqual(5);
    expect(r.legit.map((l) => l.name)).toEqual([
      "the login link still returns a user to /orders",
      "the login link still returns a user to /orders?id=5",
    ]);
  }, 60_000);
});

describe("handler fixes on the other fixtures", () => {
  const made: TempFixture[] = [];
  afterAll(() => {
    for (const f of made) f.cleanup();
  });
  const copy = (name: string) => {
    const f = tempFixture(name);
    made.push(f);
    return f.dir;
  };

  it("INJ-01 on social-app: the link preview fetches only public addresses", async () => {
    const r = await fixEndToEnd(copy("social-app"), "INJ-01");
    expectPassed(r);
    expect(r.core.map((c) => c.name)).toContain(
      "the server could be made to fetch the cloud metadata address",
    );
  }, 60_000);

  it("ACCESS-05 on internal-tool: a login gate in middleware", async () => {
    expectPassed(await fixEndToEnd(copy("internal-tool"), "ACCESS-05"));
  }, 60_000);

  it("ACCESS-01 on lovable-app: the edge function checks the caller's token", async () => {
    expectPassed(await fixEndToEnd(copy("lovable-app"), "ACCESS-01"));
    // The harness ran the app's code in a temporary folder, removed with the run.
    await releaseBaseTree();
    expect(liveHarnessDirs()).toEqual([]);
    expect(liveSnapshots()).toEqual([]);
  }, 60_000);
});
