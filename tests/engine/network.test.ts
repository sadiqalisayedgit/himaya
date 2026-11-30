import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultTransport,
  fetchAdvisories,
  fetchPackageFacts,
  type OutgoingRequest,
} from "../../src/net/registry.js";
import { KNOWN_BAD, POPULAR } from "../../src/data/index.js";

const SRC = resolve(import.meta.dirname, "..", "..", "src");
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const f = join(dir, n);
    if (statSync(f).isDirectory()) walk(f, out);
    else if (f.endsWith(".ts")) out.push(f);
  }
  return out;
}

const NETWORK = [
  /from\s+["'](node:)?(http|https|http2|net|tls|dgram|dns)["']/,
  /import\(\s*["'](node:)?(http|https|http2|net|tls|dgram|dns)["']\s*\)/,
  /require\(\s*["'](node:)?(http|https|http2|net|tls|dgram|dns)["']\s*\)/,
  /from\s+["'](undici|axios|node-fetch|got|ky)["']/,
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bglobalThis\.fetch\b/,
  /["'](curl|wget)["']/,
];

/** Modules allowed to start processes: none yet (git history and the universal runner come later). */
const PROCESS_ALLOWED = new Set<string>([
  "universal/runner.ts",
  "universal/serve.ts",
  "engine/git.ts",
  // Starts himaya/ branches and commits Himaya's own files (tripwires, fixes); never main.
  "engine/git-branch.ts",
  // M9's proof harness: runs the app's own handlers in a separate Node process (stand-in clients,
  // network modules refused); its computed import is in the runner script it writes for that process.
  "proofs/harness/run.ts",
]);
const PROCESS = [
  /from\s+["'](node:)?child_process["']/,
  /require\(\s*["'](node:)?child_process["']\s*\)/,
  /\bimport\(\s*[^"'`\s)]/,
];

const HARNESS = "proofs/harness/run.ts";
const FETCH_SWAP = "globalThis.fetch = async (input, init) => {";
/** The harness takes the browser-style sockets away from the app's code: it names them to remove them. */
const SOCKETS_GONE =
  'for (const g of ["WebSocket", "EventSource", "WebSocketStream"]) try { Object.defineProperty(globalThis, g, { value: undefined, configurable: false, writable: false }); } catch {}';

/** Template files written into users' apps may send alerts (tripwires, pattern alerts) from the user's app. */
const ALLOWED = new Set(["net/registry.ts"]);
/** serve.ts may only check that the app it started answers on 127.0.0.1 (tested below). */
const LOOPBACK_ONLY = new Set(["universal/serve.ts"]);
const TEMPLATE = /\/templates\//;

describe("network use (product rule 4)", () => {
  it("only src/net/registry.ts uses the network", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (ALLOWED.has(rel) || LOOPBACK_ONLY.has(rel) || TEMPLATE.test(`/${rel}`)) continue;
      // The proof harness replaces fetch with its recording stand-in (tested below); that one line only.
      const text = readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => !(rel === HARNESS && (l.trim() === FETCH_SWAP || l.trim() === SOCKETS_GONE)))
        .join("\n");
      for (const re of NETWORK) if (re.test(text)) offenders.push(`${rel}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });

  it("the proof harness replaces fetch with a stand-in and never calls it", () => {
    const text = readFileSync(join(SRC, HARNESS), "utf8");
    expect(
      text
        .split("\n")
        .filter((l) => /globalThis\.fetch/.test(l))
        .map((l) => l.trim()),
    ).toEqual([FETCH_SWAP]);
    expect(text).not.toMatch(/\bfetch\s*\(|from\s+["'](node:)?(http|https|net|tls)["']/);
    // The stand-in records the address and answers locally.
    expect(text).toMatch(/st\.log\.push\(\{ kind: "fetch", url/);
  });

  it("lets serve.ts connect only to 127.0.0.1", () => {
    const text = readFileSync(join(SRC, "universal", "serve.ts"), "utf8");
    expect([...text.matchAll(/connect\(\{\s*host:\s*([^,}]+)/g)].map((m) => m[1]?.trim())).toEqual([
      "LOOPBACK",
    ]);
    expect(text).toMatch(/export const LOOPBACK = "127\.0\.0\.1";/);
    expect(text).not.toMatch(/\bfetch\s*\(|from\s+["'](node:)?(http|https)["']/);
  });

  it("starts no processes and imports no computed module names outside approved modules", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (PROCESS_ALLOWED.has(rel)) continue;
      const text = readFileSync(file, "utf8");
      for (const re of PROCESS) if (re.test(text)) offenders.push(`${rel}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });

  it("sends only package names and versions to the registry", async () => {
    const sent: OutgoingRequest[] = [];
    const advisories = await fetchAdvisories(
      [
        { name: "next", version: "14.2.3" },
        { name: "../../etc/passwd", version: "1.0.0" },
        { name: "@supabase/supabase-js", version: "2.45.0" },
      ],
      (req) => {
        sent.push(req);
        return Promise.resolve({
          status: 200,
          body: JSON.stringify({
            next: [
              {
                id: 1,
                title: "Fixture advisory",
                severity: "high",
                vulnerable_versions: "<14.2.25",
              },
            ],
          }),
        });
      },
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk");
    expect(JSON.parse(sent[0]?.body ?? "")).toEqual({
      next: ["14.2.3"],
      "@supabase/supabase-js": ["2.45.0"],
    });
    expect(advisories[0]?.package).toBe("next");
  });

  it("looks up package facts by name only", async () => {
    const sent: OutgoingRequest[] = [];
    const facts = await fetchPackageFacts("@scope/pkg", (req) => {
      sent.push(req);
      return Promise.resolve({ status: 404, body: "" });
    });
    expect(facts.exists).toBe(false);
    expect(sent[0]).toEqual({ method: "GET", url: "https://registry.npmjs.org/@scope%2fpkg" });
  });

  it("refuses to contact any host but the npm registry", async () => {
    await expect(
      defaultTransport({ method: "GET", url: "https://example.invalid/x" }),
    ).rejects.toThrow(/only ever contacts/);
    await expect(
      defaultTransport({ method: "GET", url: "http://registry.npmjs.org/x" }),
    ).rejects.toThrow(/only ever contacts/);
  });
});

describe("shipped data", () => {
  it("gives every known-bad and popular entry a source and a date", () => {
    expect(KNOWN_BAD.some((p) => p.name === "himaya-fixture-known-bad")).toBe(true);
    for (const p of [...KNOWN_BAD, ...POPULAR]) {
      expect(p.name, JSON.stringify(p)).not.toBe("");
      expect(p.source, p.name).not.toBe("");
      expect(p.date, p.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
