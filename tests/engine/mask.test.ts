import { describe, expect, it } from "vitest";
import { maskSecrets, maskValue } from "../../src/engine/mask.js";
import { untrusted, type Finding } from "../../src/engine/finding.js";
import { toJson } from "../../src/report/json.js";
import { toSarif } from "../../src/report/sarif.js";
import { toTerminal } from "../../src/report/terminal.js";
import type { ScanResult } from "../../src/engine/scan.js";

// Fake secrets of each shape Himaya looks for. Built at runtime so this file holds none whole.
const join = (...p: string[]) => p.join("");
const SECRETS = [
  join("rzp_live_", "HimayaFake0123456789"),
  join("sk_live_", "51HimayaFakeKey0000000000"),
  join("whsec_", "HimayaFakeWebhook000000"),
  join("sk-ant-", "api03-HimayaFake000000000000000"),
  join("sk-proj-", "HimayaFake0000000000000000000"),
  join("ghp_", "HimayaFake000000000000000000000000000"),
  join("eyJhbGciOiJIUzI1NiJ9", ".", "eyJyb2xlIjoic2VydmljZV9yb2xlIn0", ".", "HimayaFakeSig"),
  join("AIza", "SyHimayaFake00000000000000000000000"),
];

function result(findings: Finding[]): ScanResult {
  const item = {
    checkId: "SEC-02",
    score: 105,
    breaksPromise: false,
    bucket: "fix-now" as const,
    findings,
  };
  return {
    root: "/tmp/x",
    stack: [],
    packs: [],
    fileCount: 1,
    tableCount: null,
    migrationNote: null,
    checksRun: ["SEC-02"],
    checksRequested: null,
    checksFine: [],
    findings,
    ranked: {
      fixNow: [item],
      needsAnswer: [],
      worthALook: [],
      later: [],
      // Reasons come from himaya.md: an owner may paste a key into one by mistake.
      ignored: (findings[0] ? [findings[0]] : []).map((finding) => ({
        finding,
        reason: `test key ${SECRETS[1] ?? ""}`,
        entry: { check: "SEC-02", reason: `test key ${SECRETS[1] ?? ""}` },
      })),
    },
    guardOn: false,
    surfaces: { usesAi: false, aiSdks: [], npm: true, unreadManifests: [] },
    notes: [
      {
        kind: "x",
        message: `note mentioning ${SECRETS[0] ?? ""}`.replace(SECRETS[0] ?? "", "[masked]"),
      },
    ],
    profileErrors: [],
    online: false,
    onlineChecksRun: [],
    promises: [],
    ignoreChanges: [],
    promiseChanges: [],
    platformChecklist: null,
    accessGate: { type: "host", reason: `the key ${SECRETS[0] ?? ""} is only for staging` },
    guardIgnored: [{ rule: "SEC-01", reason: `demo ${SECRETS[2] ?? ""}` }],
    tripwires: { set: 0, problems: [] },
    openFor: {},
    summaryLine:
      "Himaya engine: 1 fix now · 0 need your answer · 0 worth a look · 0 later · 0 ignored · 0 checks fine",
    durationMs: 1,
  };
}

describe("secret masking (M2)", () => {
  it("keeps a known prefix and the last four characters only", () => {
    expect(maskValue(join("rzp_live_", "abcdefgh3f2a"))).toBe("rzp_live_••••••3f2a");
    expect(maskValue("short")).toBe("••••••");
  });

  it("masks every known secret format inside free text", () => {
    for (const s of SECRETS) {
      const masked = maskSecrets(`const key = "${s}"; // from .env`);
      expect(masked).not.toContain(s);
      expect(masked).toContain("••••••");
    }
  });

  it("masks values assigned to secret-looking names", () => {
    const masked = maskSecrets("RAZORPAY_KEY_SECRET=HimayaFixtureFakeRazorpaySecret0001");
    expect(masked).not.toContain("HimayaFixtureFakeRazorpaySecret0001");
    expect(maskSecrets("key: process.env.RAZORPAY_KEY_SECRET")).toContain(
      "process.env.RAZORPAY_KEY_SECRET",
    );
  });

  it("never lets a secret value through any output path (JSON or terminal)", () => {
    const findings: Finding[] = SECRETS.map((s, i) => ({
      id: `SEC-02:${i}`,
      checkId: "SEC-02",
      pack: "core",
      tracks: ["TT-03"],
      title: "A secret key is saved in your code repository.",
      basis: "repository" as const,
      severity: "critical",
      confidence: "certain",
      exposure: "authenticated",
      touches: ["payments"],
      location: { file: ".env.local", line: i + 1 },
      evidence: untrusted(`SOME_KEY=${s}`, [s]),
      explanation: "Rotate it.",
      fix: { available: true },
    }));
    const r = result(findings);
    const out = toJson(r) + toTerminal(r, { verbose: true }) + toSarif(r, "0.0.0");
    for (const s of SECRETS) expect(out).not.toContain(s);
  });

  it("doesn't mask words after hyphenated promise ids (orders-private: Broken)", () => {
    expect(maskSecrets("- orders-private: Broken · a visitor could read orders")).toBe(
      "- orders-private: Broken · a visitor could read orders",
    );
    expect(maskSecrets("- no-secrets: Broken · a key reaches the browser")).toContain("Broken");
    expect(maskSecrets('PRIVATE_KEY="abcdef123456"')).not.toContain("abcdef123456");
    expect(maskSecrets("db_password: hunter2hunter2")).not.toContain("hunter2hunter2");
  });
});
