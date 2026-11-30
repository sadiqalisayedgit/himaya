/** M9 end-to-end fix tests for the payment checks: plan, patch, apply, verify. */
import { afterAll, beforeAll, describe, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { expectPassed, fixEndToEnd } from "../helpers/fixes.js";

describe("payment fixes on vulnerable-store", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("vulnerable-store");
  });
  afterAll(() => fx.cleanup());

  it.each(["PAY-01", "PAY-02", "PAY-03", "PAY-04", "PAY-05"])(
    "%s: the patch passes verify and the check no longer fires",
    async (check) => {
      expectPassed(await fixEndToEnd(fx.dir, check));
    },
    60_000,
  );
});

describe("payment fixes on lovable-app", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("lovable-app");
  });
  afterAll(() => fx.cleanup());

  it("PAY-02: the Stripe edge function checks the signature", async () => {
    expectPassed(await fixEndToEnd(fx.dir, "PAY-02"));
  }, 60_000);
});
