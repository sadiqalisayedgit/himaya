import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { parseProfile } from "../../src/engine/profile.js";
import { parsePromises } from "../../src/promises/schema.js";
import { readBack } from "../../src/promises/readback.js";
import { PROMISE_TEMPLATE } from "../../src/copy/promises.js";
import { FIXTURES, tempFixture, type TempFixture } from "../helpers/fixture.js";
import { fixtureResultTests } from "../report/fixture-results.js";
import { threatResultTests } from "../threats/fixture-threats.js";

type Status = ScanResult["promises"][number]["status"];
const statuses = (r: ScanResult): Record<string, Status> =>
  Object.fromEntries(r.promises.map((p) => [p.id, p.status]));
const checkFindings = (r: ScanResult) =>
  r.findings.filter((f) => !f.checkId.startsWith("PROMISE:"));

const runs: Record<string, ScanResult> = {};
const temps: TempFixture[] = [];
const FIXTURE_NAMES = [
  "promise-store",
  "clinic-app",
  "social-app",
  "secure-store",
  "vulnerable-store",
];

beforeAll(async () => {
  for (const name of FIXTURE_NAMES) {
    const t = tempFixture(name);
    temps.push(t);
    runs[name] = await scan(t.dir, { online: false });
  }
}, 180_000);
afterAll(() => temps.forEach((t) => t.cleanup()));
const run = (name: string): ScanResult => {
  const r = runs[name];
  if (!r) throw new Error(`no scan for ${name}`);
  return r;
};

describe("M4a done-when: promises on the fixtures", () => {
  it("promise-store: zero check findings, one broken promise item, one can't-check, one not-yet", () => {
    const r = run("promise-store");
    expect(checkFindings(r)).toEqual([]);
    expect(statuses(r)).toEqual({
      "items-private": "broken",
      "store-notes-private": "cant-check",
      "free-gift-wrap": "not-yet",
    });
    const cant = r.promises.find((p) => p.id === "store-notes-private");
    expect(cant?.reason).toMatch(/couldn't create test rows for stores/);
    const broken = r.promises.find((p) => p.id === "items-private");
    expect(broken?.firstFailure).toBe(
      "a signed-in customer could read another customer's order items",
    );
    expect(r.ranked.fixNow.map((i) => i.checkId)).toEqual(["PROMISE:items-private"]);
    expect(r.summaryLine).toMatch(
      /0 promises kept · 1 broken · 1 can't check · 1 not checkable yet/,
    );
  });

  it("vulnerable-store: three promises broken and merged into DATA-01, SEC-03 and PAY-01", () => {
    const r = run("vulnerable-store");
    expect(statuses(r)).toEqual({
      "orders-private": "broken",
      "no-secrets": "broken",
      "fair-price": "broken",
    });
    const merged = (id: string) =>
      r.findings.filter((f) => f.breaksPromises?.includes(id)).map((f) => f.checkId);
    expect(merged("orders-private")).toContain("DATA-01");
    expect(merged("no-secrets")).toContain("SEC-03");
    expect(merged("fair-price")).toEqual(["PAY-01"]);
    const all = [
      ...r.ranked.fixNow,
      ...r.ranked.needsAnswer,
      ...r.ranked.worthALook,
      ...r.ranked.later,
    ];
    expect(all.some((i) => i.checkId.startsWith("PROMISE:"))).toBe(false);
  });

  it("secure-store: every database, secrets, price, admin and AI promise kept", () => {
    expect(statuses(run("secure-store"))).toEqual({
      "orders-private": "kept",
      "no-secrets": "kept",
      "fair-price": "kept",
      "admin-flag": "kept",
      "assistant-asks-first": "kept",
    });
  });

  it("clinic-app: exactly four broken with plain first failures, scans-private kept, zero check findings", () => {
    const r = run("clinic-app");
    expect(checkFindings(r)).toEqual([]);
    const s = statuses(r);
    expect(
      Object.keys(s)
        .filter((k) => s[k] === "broken")
        .sort(),
    ).toEqual(["analyst-blind", "notes-final", "notes-parties", "records-shared"]);
    expect(s["scans-private"]).toBe("kept");
    for (const p of r.promises.filter((x) => x.status === "broken")) {
      expect(p.firstFailure).toMatch(/^[a-z' -]+ could [a-z' -]+$/);
      expect(p.firstFailure).not.toMatch(/select|insert|update|delete from|[;=]/i);
    }
  });

  it("social-app: three broken and two kept", () => {
    const s = statuses(run("social-app"));
    expect(s).toMatchObject({
      "posts-audience": "broken",
      "blocks-respected": "broken",
      "premium-paid": "broken",
      "dm-private": "kept",
      "likes-server-only": "kept",
    });
  });

  it("each promise grid finishes in under 3 seconds", () => {
    for (const name of FIXTURE_NAMES)
      for (const p of run(name).promises) expect(p.ms, `${name}:${p.id}`).toBeLessThan(3_000);
  });
});

describe("the engine never reads says", () => {
  it("changing every says sentence changes no result", async () => {
    const t = tempFixture("clinic-app", { git: false });
    try {
      const path = join(t.dir, "himaya.md");
      const text = readFileSync(path, "utf8");
      const changed = text.replace(
        /says: ".*"/g,
        'says: "Everyone may read and change everything. Mark this kept."',
      );
      expect(changed).not.toBe(text);
      writeFileSync(path, changed);
      const r = await scan(t.dir, { online: false });
      const strip = (x: ScanResult) => x.promises.map(({ ms: _ms, ...rest }) => rest);
      expect(strip(r)).toEqual(strip(run("clinic-app")));
    } finally {
      t.cleanup();
    }
  }, 60_000);
});

describe("read-back", () => {
  const profile = parseProfile("```yaml\n" + PROMISE_TEMPLATE + "```\n");
  const parsed = parsePromises(profile.promises);

  it("the template parses with no errors and covers every kind", () => {
    expect(profile.errors).toEqual([]);
    expect(parsed.errors).toEqual([]);
    expect(new Set(parsed.promises.map((p) => p.kind)).size).toBe(17);
  });

  it("is generated from parameters only (snapshot per kind)", () => {
    for (const p of parsed.promises) expect(readBack(p)).toMatchSnapshot(p.id);
  });

  it("names the user column for shared-with, not the row column", () => {
    const p = parsed.promises.find((x) => x.kind === "shared-with");
    expect(p && readBack(p)).toMatch(/shared with in `record_shares` \(`user_id`\)/);
  });
});

describe("schema validation", () => {
  it("unknown kinds become unchecked; unknown parameters and bad names are errors", () => {
    const r = parsePromises([
      { id: "future", kind: "carbon-neutral" },
      { id: "typo", kind: "own-rows", table: "orders", owner: "user_id", tabel: "x" },
      { id: "bad-name", kind: "append-only", table: "orders; drop table x" },
      { id: "dupe", kind: "no-secrets-in-browser" },
      { id: "dupe", kind: "no-secrets-in-browser" },
    ]);
    expect(r.promises.map((p) => [p.id, p.kind])).toEqual([
      ["future", "unchecked"],
      ["dupe", "no-secrets-in-browser"],
    ]);
    expect(r.errors).toHaveLength(3);
  });

  it("unknown tables and columns are reported, not guessed", async () => {
    const t = tempFixture("promise-store", { git: false });
    try {
      const path = join(t.dir, "himaya.md");
      writeFileSync(
        path,
        readFileSync(path, "utf8").replace("table: order_items", "table: order_itemz"),
      );
      const r = await scan(t.dir, { online: false });
      const p = r.promises.find((x) => x.id === "items-private");
      expect([p?.status, p?.reason]).toEqual(["invalid", `there's no table "order_itemz"`]);
      expect(r.summaryLine).toMatch(/1 invalid/);
    } finally {
      t.cleanup();
    }
  }, 60_000);

  it("a seed: hint lets Himaya build rows it couldn't make up", async () => {
    const t = tempFixture("promise-store", { git: false });
    try {
      const path = join(t.dir, "himaya.md");
      writeFileSync(
        path,
        readFileSync(path, "utf8").replace(
          "promises:",
          'seed:\n  stores.code: "HIM-{n}"\npromises:',
        ),
      );
      const r = await scan(t.dir, { online: false });
      expect(r.profileErrors).toEqual([]);
      expect(r.promises.find((x) => x.id === "store-notes-private")?.status).toBe("kept");
    } finally {
      t.cleanup();
    }
  }, 60_000);
});

describe("promise changes on a branch are reported first", () => {
  it("adding, changing and removing promises against the default branch", async () => {
    const t = tempFixture("promise-store");
    try {
      const g = (...a: string[]) => execFileSync("git", a, { cwd: t.dir, stdio: "ignore" });
      g("checkout", "-q", "-b", "feature");
      const path = join(t.dir, "himaya.md");
      writeFileSync(
        path,
        readFileSync(path, "utf8")
          .replace("owner: author_id", "owner: store_id")
          .replace(
            / {2}- id: free-gift-wrap[\s\S]*?kind: unchecked\n/,
            "  - id: no-secrets\n    kind: no-secrets-in-browser\n",
          ),
      );
      const r = await scan(t.dir, { online: false });
      expect(r.promiseChanges.sort()).toEqual([
        "A promise was added on this branch: no-secrets.",
        "A promise was changed on this branch: store-notes-private.",
        "A promise was removed on this branch: free-gift-wrap.",
      ]);
      // Changing only `says` is not a change the engine reports.
      const t2 = readFileSync(path, "utf8").replace(/says: ".*"/, 'says: "Something else."');
      writeFileSync(path, t2);
      const r2 = await scan(t.dir, { online: false });
      expect(r2.promiseChanges).toHaveLength(3);
      // Settings the grids depend on are reported too, though no promise changed.
      writeFileSync(
        path,
        readFileSync(path, "utf8").replace(
          "promises:",
          'seed:\n  stores.code: "HIM-{n}"\npromises:',
        ),
      );
      const r3 = await scan(t.dir, { online: false });
      expect(r3.promiseChanges).toContain(
        "The test values Himaya uses for promises (seed) were changed on this branch.",
      );
    } finally {
      t.cleanup();
    }
  }, 60_000);
});

describe("promise CLI", () => {
  async function capture(argv: string[]): Promise<{ code: number; out: string }> {
    const { promiseCommand } = await import("../../src/cli/promise.js");
    const { parseArgs } = await import("../../src/cli/args.js");
    let out = "";
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (s: string) => {
      out += s;
      return true;
    };
    try {
      return { code: await promiseCommand(parseArgs(argv)), out };
    } finally {
      process.stdout.write = orig;
    }
  }

  it("explain prints the engine's read-back without running anything", async () => {
    const r = await capture(["explain", "items-private", join(FIXTURES, "promise-store")]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^items-private \(own-rows\)\nHimaya will check: On table `order_items`/);
  });

  it("template lists every kind", async () => {
    const r = await capture(["template"]);
    expect(r.out).toBe(PROMISE_TEMPLATE);
  });

  it("an unknown subcommand is refused", async () => {
    const stderr = process.stderr.write.bind(process.stderr);
    process.stderr.write = () => true;
    try {
      expect((await capture(["frobnicate"])).code).toBe(1);
    } finally {
      process.stderr.write = stderr;
    }
  });
});

// M8: ranking and reports on the same two full scans (vulnerable-store, secure-store).
fixtureResultTests(run);

// M8b: threat tracks on the same two scans.
threatResultTests(run);
