/** M9 end-to-end fix tests for the AI checks and the handler hardening checks. */
import { afterAll, beforeAll, describe, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { expectPassed, fixEndToEnd } from "../helpers/fixes.js";

describe("AI and hardening fixes on vulnerable-store", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("vulnerable-store");
  });
  afterAll(() => fx.cleanup());

  it.each(["AI-01", "AI-02", "AI-03", "AI-05", "HARD-02", "HARD-03", "HARD-05", "HARD-07"])(
    "%s: the patch passes verify and the check no longer fires",
    async (check) => {
      expectPassed(await fixEndToEnd(fx.dir, check));
    },
    90_000,
  );
});

describe("the rest of lovable-app's fixes", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("lovable-app");
  });
  afterAll(() => fx.cleanup());

  it.each(["SEC-01", "DATA-01"])(
    "%s: the patch passes verify (SEC-01 moves the AI call into an edge function)",
    async (check) => {
      expectPassed(await fixEndToEnd(fx.dir, check));
    },
    60_000,
  );
});
