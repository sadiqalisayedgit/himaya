/**
 * Hunt mode grows with the checks (ROADMAP M5, M6): routes, server actions and payment flows are
 * surfaces, and recorded hunter candidates for them are judged by the same engine as saved promises.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createContext } from "../../src/engine/scan.js";
import { surfaces } from "../../src/hunt/surfaces.js";
import { huntCheck } from "../../src/hunt/merge.js";
import { tempFixture } from "../helpers/fixture.js";

const RECORDED = readFileSync(join(import.meta.dirname, "candidates-code.json"), "utf8");

describe("code surfaces and their candidates", () => {
  it("lists payment flows, routes and server actions with the promise kinds that fit", async () => {
    const fx = tempFixture("vulnerable-store", { git: false });
    const { ctx, dispose } = createContext(fx.dir, { online: false, checks: [] });
    try {
      const list = await surfaces(ctx, 500);
      const byId = (id: string) => list.find((s) => s.id === id);
      expect(byId("payment:/api/checkout#POST")).toMatchObject({
        kind: "payment",
        sensitive: true,
        promiseKinds: ["server-price"],
      });
      expect(byId("route:/api/orders/[id]/cancel")?.promiseKinds).toContain("admin-only-action");
      expect(list.some((s) => s.kind === "action" && s.files[0] === "app/admin/actions.ts")).toBe(
        true,
      );
      // Payment flows come straight after tables.
      const kinds = list.map((s) => s.kind).filter((k) => k !== "table");
      expect(kinds[0]).toBe("payment");
    } finally {
      await dispose();
      fx.cleanup();
    }
  }, 120_000);

  it("a price from the browser and an admin page anyone can open need an answer; the fixed shop keeps both", async () => {
    // Without the shops' own fair-price promise, the hunter's price rule is new and gets judged.
    const copy = (name: string) => {
      const fx = tempFixture(name, { git: false });
      const md = join(fx.dir, "himaya.md");
      writeFileSync(md, readFileSync(md, "utf8").replace(/ {2}- id: fair-price\n( {4}.*\n)+/, ""));
      return fx;
    };
    const vuln = copy("vulnerable-store");
    const safe = copy("secure-store");
    try {
      const bad = await huntCheck(vuln.dir, RECORDED);
      expect(bad.alreadyKnown).toBe(0);
      expect(bad.needsAnswer.map((i) => [i.id, i.firstFailure]).sort()).toEqual([
        ["admin-area", "a signed-in user who isn't an admin could open /admin"],
        [
          "assistant-confirms",
          "the AI could update orders through the tool update_order without the user confirming",
        ],
        [
          "checkout-price",
          "a buyer could change the amount /api/checkout charges (app/api/checkout/route.ts:9)",
        ],
      ]);
      const good = await huntCheck(safe.dir, RECORDED);
      expect(good.needsAnswer).toEqual([]);
      expect(good.worthKeeping.map((i) => i.id).sort()).toEqual([
        "admin-area",
        "assistant-confirms",
        "checkout-price",
      ]);
    } finally {
      vuln.cleanup();
      safe.cleanup();
    }
  }, 180_000);
});
