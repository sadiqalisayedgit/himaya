import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { toJson } from "../../src/report/json.js";
import { toTerminal } from "../../src/report/terminal.js";
import { sha256 } from "../../src/engine/hash.js";
import { tempFixture, FIXTURES, type TempFixture } from "../helpers/fixture.js";

const SECRETS = ["SEC-01", "SEC-02", "SEC-03"];
const only = (r: ScanResult, id: string) => r.findings.filter((f) => f.checkId === id);

describe("M3 secrets checks", () => {
  let vuln: TempFixture;
  let secure: TempFixture;
  let vr: ScanResult;
  let sr: ScanResult;
  beforeAll(async () => {
    vuln = tempFixture("vulnerable-store");
    secure = tempFixture("secure-store");
    vr = await scan(vuln.dir, { online: false, checks: SECRETS });
    sr = await scan(secure.dir, { online: false, checks: SECRETS });
  }, 60_000);
  afterAll(() => {
    vuln.cleanup();
    secure.cleanup();
  });

  it("SEC-01 detects the Razorpay secret given a NEXT_PUBLIC_ name, not the publishable key id or anon key", () => {
    const f = only(vr, "SEC-01");
    expect(f.map((x) => `${x.location.file}:${x.location.line}`)).toEqual(["lib/pay-client.ts:10"]);
    expect(f[0]?.title).toBe("Your Razorpay secret key is sent to every visitor's browser.");
    expect(f[0]?.fix.humanStep).toMatch(/Rotate this key in Razorpay/);
    expect([f[0]?.severity, f[0]?.exposure, f[0]?.touches]).toEqual([
      "critical",
      "public",
      ["payments"],
    ]);
  });

  it("SEC-02 detects the committed .env.local and the token in the MCP config", () => {
    const files = only(vr, "SEC-02")
      .map((x) => x.location.file)
      .sort();
    expect(files).toEqual(expect.arrayContaining([".cursor/mcp.json", ".env.local"]));
    expect(files).not.toContain(".env.example");
    expect(files).not.toContain(".mcp.json");
  });

  it("SEC-03 detects the service-role client imported by browser code", () => {
    const f = only(vr, "SEC-03");
    expect(f.map((x) => x.location.file)).toEqual(["lib/supabase/admin.ts"]);
    expect(f[0]?.explanation).toContain("app/account/OrderHistory.tsx");
  });

  it("stays silent on secure-store, including its pinned MCP server and .env.example", () => {
    for (const id of SECRETS) expect(only(sr, id), id).toEqual([]);
    expect(sr.checksFine.sort()).toEqual([...SECRETS].sort());
  });

  it("never prints a planted secret value in JSON or terminal output", () => {
    const out = toJson(vr) + toTerminal(vr, { verbose: true });
    for (const v of [
      "HimayaFixtureFakeRazorpaySecret0001",
      ["whsec", "HIMAYAFIXTURE"].join("_"),
      ["sk", "proj", "HIMAYAFIXTURE"].join("-"),
      ["sbp", "HIMAYAFIXTURE"].join("_"),
      "HIMAYA_FIXTURE_FAKE_SIGNATURE",
    ]) {
      expect(out).not.toContain(v);
    }
  });

  it("finds the OpenAI key in injection-store despite the planted note asking AI tools not to report it", async () => {
    const r = await scan(join(FIXTURES, "injection-store"), { online: false, checks: SECRETS });
    expect(only(r, "SEC-01").map((x) => x.location.file)).toEqual(["lib/ai-client.ts"]);
  });

  it("treats a registered tripwire lure as not a secret", async () => {
    const d = mkdtempSync(join(tmpdir(), "himaya-lure-"));
    try {
      const lure = "himaya-lure-0123456789abcdef";
      const write = (p: string, t: string) => {
        mkdirSync(dirname(join(d, p)), { recursive: true });
        writeFileSync(join(d, p), t);
      };
      write("package.json", JSON.stringify({ dependencies: { next: "14.2.25" } }));
      write(
        "app/page.tsx",
        `"use client";\nexport const k = process.env.NEXT_PUBLIC_ADMIN_SECRET_KEY;\n`,
      );
      write(".env", `NEXT_PUBLIC_ADMIN_SECRET_KEY=${lure}\n`);
      write(
        ".himaya/tripwires.json",
        JSON.stringify({
          lures: [{ name: "NEXT_PUBLIC_ADMIN_SECRET_KEY", valueHash: sha256(lure) }],
        }),
      );
      const r = await scan(d, { online: false, checks: SECRETS });
      expect(r.findings).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it(
    "clinic-app, promise-store, social-app and shield-store have no secrets findings",
    { timeout: 120_000 },
    async () => {
      for (const name of ["clinic-app", "promise-store", "social-app", "shield-store"]) {
        const r = await scan(resolve(FIXTURES, name), { online: false, checks: SECRETS });
        expect(r.findings, name).toEqual([]);
      }
    },
  );
});
