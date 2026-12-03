/**
 * Threat tracks (ROADMAP M8b): the generated track file, the strict generator, the status rules,
 * and the `threats` and `catalog` commands. The fixture Done-when runs on the shared scans in
 * tests/promises (see fixture-threats.ts).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  checksFromCatalogue,
  generateTracks,
  tracksYaml,
  TracksSourceError,
  TRACKS_WITHOUT_GAPS,
} from "../../scripts/gen-tracks.js";
import { loadTracks, longDate, parseTracks, TracksError } from "../../src/threats/tracks.js";
import { checkState, evaluateTracks, trackStatus } from "../../src/threats/evaluate.js";
import { threatsJson, threatsTerminal } from "../../src/report/threats.js";
import { catalog, catalogCommand, threatsCommand } from "../../src/cli/threats.js";
import { TRACK_KEYWORDS, CHECK_KEYWORDS } from "../../src/copy/threats.js";
import type { PromiseResult } from "../../src/promises/check.js";
import { writeFileSync } from "node:fs";
import { parseArgs } from "../../src/cli/args.js";
import { CHECKS } from "../../src/engine/checks-list.js";
import type { ScanResult } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";
import { finding } from "../helpers/report.js";
import { scratchDir } from "../helpers/fixture.js";

const ROOT = resolve(import.meta.dirname, "..", "..");
const THREATS_MD = readFileSync(resolve(ROOT, "docs", "THREATS.md"), "utf8");
const CHECKS_MD = readFileSync(resolve(ROOT, "docs", "CHECKS.md"), "utf8");

const ALL_PACKS = ["core", "nextjs", "supabase", "razorpay", "stripe"];

/** A scan result where every check ran clean, adjusted by `over`. */
function result(over: Partial<ScanResult> = {}): ScanResult {
  return {
    root: "/tmp/x",
    stack: [],
    packs: ["core", "nextjs", "vite", "supabase", "razorpay", "stripe"].map((id) => ({
      id,
      label: id,
      ran: ALL_PACKS.includes(id),
      checks: [],
    })),
    fileCount: 10,
    tableCount: 3,
    migrationNote: null,
    checksRun: CHECKS.map((c) => c.id),
    checksRequested: null,
    checksFine: CHECKS.map((c) => c.id),
    findings: [],
    ranked: { fixNow: [], needsAnswer: [], worthALook: [], later: [], ignored: [] },
    notes: [],
    profileErrors: [],
    promises: [],
    ignoreChanges: [],
    promiseChanges: [],
    platformChecklist: null,
    accessGate: null,
    openFor: {},
    tripwires: { set: 0, problems: [] },
    guardOn: false,
    guardIgnored: [],
    surfaces: { usesAi: true, aiSdks: ["openai"], npm: true, unreadManifests: [] },
    online: false,
    onlineChecksRun: [],
    summaryLine: "",
    durationMs: 1,
    ...over,
  };
}

const later = (findings: Finding[]) => ({
  fixNow: [],
  needsAnswer: [],
  worthALook: [],
  later: findings.map((f) => ({
    checkId: f.checkId,
    score: 10,
    breaksPromise: false,
    bucket: "worth-a-look" as const,
    findings: [f],
  })),
  ignored: [],
});

/** The reason of a check that wasn't checked ("" for any other state). */
const reasonOf = (c: ReturnType<typeof checkState>): string =>
  c.state === "not-checked" ? c.reason : "";

const statuses = (r: ScanResult) =>
  Object.fromEntries(evaluateTracks(r, loadTracks(), () => "x").map((t) => [t.track.id, t.status]));

async function capture(fn: () => Promise<number> | number): Promise<{ code: number; out: string }> {
  const out: string[] = [];
  const o = vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => {
    out.push(String(c));
    return true;
  });
  const e = vi.spyOn(process.stderr, "write").mockImplementation((c: string | Uint8Array) => {
    out.push(String(c));
    return true;
  });
  try {
    return { code: await fn(), out: out.join("") };
  } finally {
    o.mockRestore();
    e.mockRestore();
  }
}

describe("tracks.yaml is generated from THREATS.md", () => {
  it("the committed file is exactly what the generator makes from today's docs", () => {
    const committed = readFileSync(resolve(ROOT, "src", "threats", "tracks.yaml"), "utf8");
    expect(committed).toBe(tracksYaml(THREATS_MD, CHECKS_MD));
  });

  it("every track references only existing checks, and every check is mapped to a track", () => {
    const t = loadTracks();
    const ids = CHECKS.map((c) => c.id);
    expect(checksFromCatalogue(CHECKS_MD).map((c) => c.id)).toEqual(ids);
    for (const track of t.tracks) for (const c of track.checks) expect(ids).toContain(c);
    for (const id of ids)
      expect([id, t.tracks.some((x) => x.checks.includes(id))]).toEqual([id, true]);
    expect(t.tracks.map((x) => x.id)).toEqual([
      "TT-01",
      "TT-02",
      "TT-03",
      "TT-04",
      "TT-05",
      "TT-06",
      "TT-07",
    ]);
    expect(t.reviewed).toBe("2026-11-22");
  });

  it("reads the table's ranges, families, planned checks and layers", () => {
    const t = loadTracks().tracks;
    const get = (id: string) => t.find((x) => x.id === id);
    expect(get("TT-01")?.checks).toEqual(["DEPS-01", "DEPS-02", "DEPS-03"]);
    expect(get("TT-01")?.layers).toEqual(["shields"]);
    expect(get("TT-02")?.checks).toContain("HARD-09");
    expect(get("TT-02")?.checks).not.toContain("DATA-06");
    expect(get("TT-02")?.checks.filter((c) => c.startsWith("PAY-"))).toHaveLength(5);
    expect(get("TT-02")?.layers).toEqual(["promises", "guard", "tripwires", "pattern-alerts"]);
    expect(get("TT-04")?.planned).toEqual(["AGENT-04"]);
    expect(get("TT-05")?.planned).toEqual(["AI-04"]);
    expect(get("TT-06")?.layers).toEqual(["tripwires", "pattern-alerts"]);
    expect(get("TT-07")?.checks).toEqual(["DATA-06"]);
  });

  const row = THREATS_MD.split("\n").find((l) => l.startsWith("| TT-01 |")) ?? "";
  const swap = (from: string, to: string) => {
    // Each case must really change the text, or it tests nothing.
    expect(THREATS_MD).toContain(from);
    return THREATS_MD.replace(from, to);
  };
  const cases: [string, () => string][] = [
    ["an unknown check", () => swap(row, row.replace(", DEPS-03", ", DEPS-09"))],
    ["text it can't read", () => swap(row, row.replace(", DEPS-03", ", most dependency problems"))],
    ["a check no track maps", () => swap(row, row.replace(", DEPS-03", ""))],
    ["a range across families", () => swap(row, row.replace("DEPS-01, ", "DEPS-01 to SEC-02, "))],
    [
      "a planned check that already exists",
      () => swap(row, row.replace(" · stopgap", " · v0.2: DEPS-01 · stopgap")),
    ],
    ["a track without its section", () => swap("## TT-07 · ", "## TT-08 · ")],
    ["an unknown layer", () => swap("- **Tripwires**", "- **Honeypots**")],
    ["no review date", () => swap("**Last full review: 22 November 2026**", "Reviewed recently")],
    ["a misspelt gaps marker", () => swap("**Gaps:** DATA-06 checks", "**Gaps.** DATA-06 checks")],
    ["a singular gap marker", () => swap("**Gaps:** DATA-06 checks", "**Gap:** DATA-06 checks")],
    ["a track with no gaps paragraph", () => swap("**Gaps:** DATA-06 checks", "DATA-06 checks")],
    [
      "a gap stated for a track listed as having none",
      () =>
        swap(
          "**Himaya defends with:** HARD-02 (rate limits",
          "**Gaps:** none yet.\n\n**Himaya defends with:** HARD-02 (rate limits",
        ),
    ],
    ["a repeated track row", () => swap(row, `${row}\n${row}`)],
    [
      "a check ID inside parentheses",
      () => swap(row, row.replace("(online,", "(DEPS-04 too, online,")),
    ],
    ["a layer bullet that names no track", () => swap("(TT-02, TT-06)", "(see below)")],
  ];
  it.each(cases)("the generator stops the build on %s", (_name, md) => {
    expect(() => generateTracks(md(), CHECKS_MD)).toThrow(TracksSourceError);
  });

  it("a layer bullet that wraps onto the next line keeps its tracks", () => {
    const wrapped = THREATS_MD.replace(
      /^(- \*\*Tripwires\*\*[^\n]*?) (\(TT-02, TT-06\))/m,
      "$1\n  $2",
    );
    expect(wrapped).not.toBe(THREATS_MD);
    const t = generateTracks(wrapped, CHECKS_MD).tracks;
    expect(t.find((x) => x.id === "TT-06")?.layers).toContain("tripwires");
  });

  it("keywords keep named risks that carry an ID (ASI01 Agent Goal Hijack) and drop figures", () => {
    const t = loadTracks().tracks;
    expect(t.find((x) => x.id === "TT-05")?.keywords).toContain("Agent Goal Hijack");
    expect(t.flatMap((x) => x.keywords).some((k) => /\d/.test(k))).toBe(false);
    expect(TRACKS_WITHOUT_GAPS).toEqual(["TT-06"]);
  });

  it("the loader refuses a track file with an unknown check or a wrong shape", () => {
    const good = loadTracks();
    expect(() =>
      parseTracks({ ...good, tracks: [{ ...good.tracks[0], checks: ["SEC-99"] }] }),
    ).toThrow(TracksError);
    expect(() => parseTracks({ ...good, tracks: [{ ...good.tracks[0], layers: ["x"] }] })).toThrow(
      TracksError,
    );
    expect(() => parseTracks({ ...good, reviewed: "soon" })).toThrow(TracksError);
    expect(() => parseTracks({ ...good, tracks: [] })).toThrow(TracksError);
    expect(() => parseTracks("tracks")).toThrow(TracksError);
    expect(() => parseTracks({ ...good, tracks: [...good.tracks, good.tracks[0]] })).toThrow(
      TracksError,
    );
    expect(longDate("2026-11-02")).toBe("2 November 2026");
  });
});

describe("track status", () => {
  it("a clean full-stack project is Defended everywhere", () => {
    expect(new Set(Object.values(statuses(result())))).toEqual(new Set(["defended"]));
  });

  it("a finding makes its tracks At risk, and an ignored finding still counts", () => {
    expect(statuses(result({ ranked: later([finding({ checkId: "DATA-06" })]) }))["TT-07"]).toBe(
      "at-risk",
    );
    const f = finding({ checkId: "HARD-02" });
    const r = result({
      ranked: {
        fixNow: [],
        needsAnswer: [],
        worthALook: [],
        later: [],
        ignored: [{ finding: f, reason: "fine", entry: { check: "HARD-02", reason: "fine" } }],
      },
    });
    const s = statuses(r);
    expect([s["TT-02"], s["TT-06"], s["TT-03"]]).toEqual(["at-risk", "at-risk", "defended"]);
    expect(
      threatsTerminal(
        evaluateTracks(r, loadTracks(), () => "x"),
        "2026-11-22",
      ),
    ).toContain(
      "HARD-02 No rate limit on login, codes or checkout: 1 finding you ignored (still counted here)",
    );
  });

  const promise = (id: string, kind: PromiseResult["kind"], status: PromiseResult["status"]) =>
    ({ id, kind, status, cases: 3, readBack: "r", mergedInto: [], ms: 1 }) as PromiseResult;

  it("a broken promise makes its own track At risk, merged into a finding or not", () => {
    const r = result({
      promises: [
        promise("assistant-asks-first", "ai-asks-first", "broken"),
        promise("orders-private", "own-rows", "kept"),
        promise("odd", "own-rows", "cant-check"),
      ],
    });
    const results = evaluateTracks(r, loadTracks(), () => "x");
    expect(results.find((t) => t.track.id === "TT-05")?.status).toBe("at-risk");
    expect(results.find((t) => t.track.id === "TT-02")?.status).toBe("defended");
    expect(threatsTerminal(results, "2026-11-22")).toContain(
      'Your promise "assistant-asks-first" is broken.',
    );
    expect(threatsTerminal(results, "2026-11-22")).toContain(
      "Your promises here: 1 kept; couldn't be checked: odd (shown, never counted towards Defended)",
    );
  });

  it("AI called without an SDK (a fetch to a provider) makes the AI checks apply", () => {
    const r = result({
      surfaces: { usesAi: true, aiSdks: [], npm: true, unreadManifests: [] },
    });
    expect(statuses(r)["TT-05"]).toBe("defended");
    expect(checkState(r, "AI-01")).toEqual({ id: "AI-01", state: "clean" });
  });

  it("a JavaScript app with code in another language isn't Defended on checks that didn't read it", () => {
    const r = result({
      surfaces: {
        usesAi: true,
        aiSdks: ["openai"],
        npm: true,
        unreadManifests: ["agent/requirements.txt"],
      },
    });
    const s = statuses(r);
    for (const id of ["TT-01", "TT-02", "TT-03", "TT-05", "TT-06"])
      expect([id, s[id]]).toEqual([id, "not-fully-checked"]);
    // DATA-06 reads SQL, which it read in full.
    expect(s["TT-07"]).toBe("defended");
    expect(reasonOf(checkState(r, "ACCESS-01"))).toContain("agent/requirements.txt");
  });

  it("a monorepo whose app sits in a subfolder never reads as Not applicable or Defended", () => {
    const r = result({
      packs: result().packs.map((p) => ({ ...p, ran: p.id === "core" })),
      checksRun: CHECKS.filter((c) => c.pack === "core").map((c) => c.id),
      tableCount: null,
      surfaces: {
        usesAi: false,
        aiSdks: [],
        npm: false,
        unreadManifests: ["apps/web/package.json"],
      },
    });
    const s = statuses(r);
    expect(Object.values(s).every((x) => x === "not-fully-checked")).toBe(true);
    expect(checkState(r, "DATA-01")).toMatchObject({ state: "not-checked" });
  });

  it("a partly read schema and a host-provided login are Not fully checked", () => {
    for (const kind of ["schema-problem", "schema-incomplete", "migration-skipped"]) {
      const s = statuses(result({ notes: [{ kind, message: "x" }] }));
      expect([kind, s["TT-07"], s["TT-02"]]).toEqual([
        kind,
        "not-fully-checked",
        "not-fully-checked",
      ]);
    }
    const gated = result({ accessGate: { type: "host", reason: "Vercel protection" } });
    expect(reasonOf(checkState(gated, "ACCESS-05"))).toContain("Unverified");
    expect(statuses(gated)["TT-02"]).toBe("not-fully-checked");
  });

  it("an empty folder has nothing to check: every track is Not applicable", () => {
    const s = statuses(result({ fileCount: 0 }));
    expect(new Set(Object.values(s))).toEqual(new Set(["not-applicable"]));
  });

  it("no Supabase, no payments and no AI SDK are Not applicable, never Defended", () => {
    const r = result({
      packs: result().packs.map((p) => ({ ...p, ran: p.id === "core" || p.id === "nextjs" })),
      checksRun: CHECKS.filter((c) => !/^(DATA|PAY)-|^SEC-03$/.test(c.id)).map((c) => c.id),
      tableCount: null,
      surfaces: { usesAi: false, aiSdks: [], npm: true, unreadManifests: [] },
    });
    const s = statuses(r);
    expect(s["TT-05"]).toBe("not-applicable");
    expect(s["TT-07"]).toBe("not-applicable");
    expect(s["TT-02"]).toBe("defended");
    expect(checkState(r, "PAY-01")).toEqual({
      id: "PAY-01",
      state: "not-applicable",
      reason: "no Razorpay or Stripe found",
    });
    const text = threatsTerminal(
      evaluateTracks(r, loadTracks(), () => "x"),
      "2026-11-22",
    );
    expect(text).toContain(
      "Doesn't apply: PAY-01, PAY-02, PAY-03, PAY-04, PAY-05 (no Razorpay or Stripe found).",
    );
    expect(text).toContain("None of Himaya's checks for this track apply to this project.");
  });

  it("a check that couldn't finish, a file limit or unreadable migrations make it Not fully checked", () => {
    const errored = result({ checksRun: CHECKS.map((c) => c.id).filter((id) => id !== "HARD-02") });
    expect(statuses(errored)["TT-06"]).toBe("not-fully-checked");
    expect(
      statuses(result({ notes: [{ kind: "file-limit", message: "Stopped." }] }))["TT-04"],
    ).toBe("not-fully-checked");
    const noSchema = statuses(result({ tableCount: null }));
    expect([noSchema["TT-07"], noSchema["TT-02"]]).toEqual([
      "not-fully-checked",
      "not-fully-checked",
    ]);
  });

  it("a project Himaya's deep checks can't read is Not fully checked, not Defended", () => {
    const r = result({
      packs: result().packs.map((p) => ({ ...p, ran: p.id === "core" })),
      checksRun: CHECKS.filter((c) => c.pack === "core").map((c) => c.id),
      tableCount: null,
      surfaces: { usesAi: false, aiSdks: [], npm: false, unreadManifests: ["requirements.txt"] },
    });
    const s = statuses(r);
    for (const id of ["TT-01", "TT-02", "TT-03", "TT-05", "TT-06"])
      expect([id, s[id]]).toEqual([id, "not-fully-checked"]);
    expect(s["TT-07"]).toBe("not-fully-checked");
    expect(checkState(r, "AI-02")).toMatchObject({ state: "not-checked" });
    // Checks that read any project the same way still count.
    expect(checkState(r, "SEC-02")).toEqual({ id: "SEC-02", state: "clean" });
    expect(checkState(r, "AGENT-05")).toEqual({ id: "AGENT-05", state: "clean" });
    expect(checkState(r, "ACCESS-01")).toMatchObject({ state: "not-checked" });
    // A project with no manifest at all has no dependencies to check.
    const bare = result({
      surfaces: { usesAi: false, aiSdks: [], npm: false, unreadManifests: [] },
    });
    expect(checkState(bare, "DEPS-01")).toMatchObject({ state: "not-applicable" });
  });

  it("the rules, in order: findings, then not checked, then clean, then not applicable", () => {
    const found = { id: "A", state: "found" as const, findings: [], ignored: [] };
    const clean = { id: "B", state: "clean" as const };
    const na = { id: "C", state: "not-applicable" as const, reason: "r" };
    const nc = { id: "D", state: "not-checked" as const, reason: "r" };
    expect(trackStatus([], [])).toBe("not-yet-covered");
    expect(trackStatus([nc, found], [])).toBe("at-risk");
    expect(trackStatus([clean], ["p"])).toBe("at-risk");
    expect(trackStatus([clean, nc], [])).toBe("not-fully-checked");
    expect(trackStatus([clean, na], [])).toBe("defended");
    expect(trackStatus([na], [])).toBe("not-applicable");
  });

  it("detection and prevention layers are shown but never change a status", () => {
    const r = result({ ranked: later([finding({ checkId: "HARD-02" })]), guardOn: true });
    const a = evaluateTracks(r, loadTracks(), () => "Tripwires: 3 set, tested");
    const b = evaluateTracks(r, loadTracks(), () => "nothing");
    expect(a.map((t) => t.status)).toEqual(b.map((t) => t.status));
    const text = threatsTerminal(a, "2026-11-22");
    expect(text).toContain("Tripwires: 3 set, tested (detection, not defence)");
    expect(text).toContain("(prevention, not counted as Defended)");
  });

  it("file paths from the project are cleaned and masked in both formats", () => {
    const fake = ["sk_live_", "51HimayaFakeKey0000000000"].join("");
    const f = finding({ checkId: "SEC-02", location: { file: `config/${fake}\n.ts`, line: 3 } });
    const results = evaluateTracks(result({ ranked: later([f]) }), loadTracks(), () => "x");
    const text = threatsTerminal(results, "2026-11-22");
    const json = threatsJson(results, "2026-11-22");
    for (const out of [text, json]) expect(out).not.toContain(fake);
    expect(text).not.toMatch(/config\/[^\n]*\n\.ts/);
  });
});

describe("the threats and catalog commands", () => {
  it("threats refuses unknown options and extra folders", async () => {
    expect((await capture(() => threatsCommand(parseArgs(["--jsn"])))).code).toBe(2);
    expect((await capture(() => threatsCommand(parseArgs(["a", "b"])))).code).toBe(2);
    const missing = await capture(() =>
      threatsCommand(parseArgs([resolve(scratchDir("himaya-threats-"), "nope")])),
    );
    expect(missing.code).toBe(2);
    expect(missing.out).toMatch(/Not a folder/);
  });

  it("threats --json on a folder with one plain file is valid and honest", async () => {
    const dir = scratchDir("himaya-threats-");
    writeFileSync(resolve(dir, "README.md"), "# Notes\n");
    const r = await capture(() => threatsCommand(parseArgs([dir, "--json"])));
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out) as { reviewed: string; tracks: { id: string; status: string }[] };
    expect(out.reviewed).toBe("2026-11-22");
    // The agent-config and secret checks read any folder, and found nothing.
    expect(out.tracks.find((t) => t.id === "TT-04")?.status).toBe("defended");
    expect(out.tracks).toHaveLength(7);
    expect(out.tracks.some((t) => t.status === "defended")).toBe(true);
    // No web stack: the access and hardening checks weren't run, so TT-02 can't be Defended.
    expect(out.tracks.find((t) => t.id === "TT-02")?.status).toBe("not-fully-checked");
  });

  it("catalog --json lists every check and track with plain descriptions and keywords", async () => {
    const r = await capture(() => catalogCommand(parseArgs(["--json"])));
    expect(r.code).toBe(0);
    const c = JSON.parse(r.out) as ReturnType<typeof catalog>;
    expect(c.checks.map((x) => x.id)).toEqual(CHECKS.map((x) => x.id));
    for (const x of c.checks) {
      expect([x.id, x.tracks.length > 0, x.keywords.length > 0, x.title.length > 0]).toEqual([
        x.id,
        true,
        true,
        true,
      ]);
    }
    // Each check's plain "Says" line from CHECKS.md.
    expect(c.checks.filter((x) => x.says === "").map((x) => x.id)).toEqual([]);
    expect(c.checks.find((x) => x.id === "DATA-04")?.says).toBe(
      "Any customer can make themselves an admin.",
    );
    const words = [...c.tracks, ...c.checks].flatMap((x) => x.keywords).map((k) => k.toLowerCase());
    for (const k of ["artex", "llmjacking", "prompt injection", "mcp", "slopsquatting"])
      expect([k, words.includes(k)]).toEqual([k, true]);
    expect(c.tracks.find((t) => t.id === "TT-03")?.keywords).toContain("LLMjacking");
    expect(c.unverified).toMatch(/Unverified/);
  });

  it("hand-kept keywords name only real tracks and checks", () => {
    const tracks = loadTracks().tracks.map((t) => t.id);
    expect(Object.keys(TRACK_KEYWORDS).sort()).toEqual([...tracks].sort());
    expect(Object.keys(CHECK_KEYWORDS).sort()).toEqual(CHECKS.map((c) => c.id).sort());
  });

  it("catalog in the terminal, and its refusals", async () => {
    const r = await capture(() => catalogCommand(parseArgs([])));
    expect(r.code).toBe(0);
    expect(r.out).toContain("TT-07 · Side-channel leaks of hidden data: DATA-06");
    expect(r.out).toContain("  DATA-06 Hidden rows may leak through query timing");
    expect((await capture(() => catalogCommand(parseArgs(["somewhere"])))).code).toBe(2);
    expect((await capture(() => catalogCommand(parseArgs(["--all"])))).code).toBe(2);
  });
});
