/** Runs a scan: discover the project, run the packs that apply, rank, and summarise. */
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
import { isRecord, parseJsonc } from "./configs.js";
import { hasGuard } from "../guard/install.js";
import { createTextReader, walkProject, type ProjectFile, type ScanNote } from "./files.js";
import { discover, describeStack } from "./discover.js";
import { loadProfile } from "./profile.js";
import { buildCodeModel, type CodeModel } from "./project.js";
import { loadSchema, MIGRATION_TIME_LIMIT, type Schema } from "./schema.js";
import type { ScanContext, ScanOptions } from "./context.js";
import type { Finding } from "./finding.js";
import type { PackRun } from "./packs.js";
import { HARM_ORDER, rank, type Ranked } from "./rank.js";
import { CHECK_IDS } from "./checks-list.js";
import { basisOf } from "./basis.js";
import { PACKS } from "../packs/index.js";
import { checkPromises, promiseSummary, type PromiseResult } from "../promises/check.js";
import {
  defaultBranchProfile,
  ignoreChanges,
  newIgnoreEntries,
  newIntendedAnswers,
  promiseChanges,
} from "../promises/changes.js";
import { platformChecklist, type PlatformChecklist } from "../copy/platforms.js";
import { readRecord, tripwireProblems } from "../tripwires/manager.js";
import { openSince, type OpenFor } from "../history/since.js";
import { pendingHunt } from "../hunt/merge.js";
import type { RankedItem } from "./rank.js";
import { oneLine } from "./text.js";
import { MANIFEST_FILE } from "../universal/manifests.js";
import { usesAi } from "../packs/core/checks/ai.js";

export const SCAN_TIME_LIMIT_MS = 60_000;
/** The most code files the code model reads; beyond this a scan says what it skipped. */
export const MAX_CODE_FILES = 4_000;
const CODE_PATH = /\.(m?[jt]sx?|cjs|cts|mts)$/;
/** Test, spec and story files, anywhere. */
const TEST_FILE = /\.(test|spec|stories)\.[cm]?[jt]sx?$/;
/** Test folders, outside the places an app serves requests from. */
const TEST_DIR = /(^|\/)(tests?|__tests__|__mocks__|e2e|cypress|playwright)\//;
/**
 * Folders that hold routes and server functions: a `test/` folder in them is a reachable endpoint
 * (often a debug or seed route), so it is always checked.
 */
const ROUTABLE = /^(src\/)?(app|pages|api|server)\/|^supabase\/functions\//;
const isTestCode = (path: string) =>
  TEST_FILE.test(path) || (TEST_DIR.test(path) && !ROUTABLE.test(path));

export type ScanResult = {
  root: string;
  stack: string[];
  packs: PackRun[];
  fileCount: number;
  tableCount: number | null;
  migrationNote: string | null;
  checksRun: string[];
  /** The checks `--checks` asked for, or null for a full scan. */
  checksRequested: string[] | null;
  checksFine: string[];
  findings: Finding[];
  ranked: Ranked;
  notes: { kind: string; message: string; file?: string }[];
  profileErrors: string[];
  /** The owner's promises and what happened to each (empty when there are none). */
  promises: PromiseResult[];
  /** Ignores and Guard red lines added, changed or removed on this branch: reported first. */
  ignoreChanges: string[];
  /** Promises added, changed or removed on this branch: reported next, in every format. */
  promiseChanges: string[];
  /** The builder's "check this yourself" reminders: never findings, never counted. */
  platformChecklist: PlatformChecklist | null;
  /** Protection the owner says the host provides (ACCESS-05 is off): a reminder, with the reason. */
  accessGate: { type: "host"; reason: string } | null;
  /** For data and secrets Fix now items, how long the line behind them has been there (git). */
  openFor: Record<string, OpenFor>;
  /** Tripwires set in this app (decoys and lures) and anything wrong with them. */
  tripwires: { set: number; problems: string[] };
  /** Whether .claude/settings.json runs Himaya Guard (both its entries, as init writes them). */
  guardOn: boolean;
  /** Guard red lines the owner switched off in himaya.md, each with its reason. */
  guardIgnored: { rule: string; reason: string }[];
  /** What the project has that decides whether some checks apply (himaya threats). */
  surfaces: {
    /** An AI SDK, or a fetch to an AI provider, as the AI checks decide it (full scans only). */
    usesAi: boolean;
    aiSdks: string[];
    /** A package.json at the top of the folder that Himaya could read. */
    npm: boolean;
    /** Package manifests the deep checks didn't read: other ecosystems, nested package.json files, or an unreadable top one. */
    unreadManifests: string[];
  };
  online: boolean;
  /** Checks that actually used the network (only with --online). */
  onlineChecksRun: string[];
  summaryLine: string;
  durationMs: number;
};

export class ScanError extends Error {}

/** Checks that run last, so the time limit takes them first: hardening and housekeeping. */
const RUN_LAST = /^(HARD-0[235-7]|DATA-06)$/;

/**
 * Repository facts (src/engine/basis.ts): a committed key, a pinned version, a config file. They
 * read only the project's files (and `git ls-files`, itself time-limited), never the code model or
 * the database, so they take milliseconds. They run first and the time limit never skips them: a
 * slow database load can't drop the key check.
 *
 * With --online, DEPS-02 and DEPS-04 also call the registry (up to 15 s a call, and DEPS-04 may
 * make many), so then they are not instant: they keep the limit and their place after the
 * database checks, and a slow registry can't push the database checks out.
 */
const NETWORK_CHECKS = new Set(["DEPS-02", "DEPS-04"]);
export function isFactCheck(id: string, online = false): boolean {
  return basisOf(id) === "repository" && !(online && NETWORK_CHECKS.has(id));
}

/** Whether the time limit may skip a check. */
export function timeLimitApplies(id: string, online: boolean): boolean {
  return !isFactCheck(id, online);
}

/**
 * The order checks run in: repository facts first (keys first, then the harm order), then
 * database rules (the data people can read or change), then the other secret checks, then the
 * harm order (src/engine/rank.ts), then everything else, hardening last.
 */
export function checkPriority(id: string, online = false): number {
  if (isFactCheck(id, online)) {
    if (id === "SEC-02") return 0;
    const harm = HARM_ORDER.indexOf(id);
    return harm !== -1 ? 1 + harm : 50 + CHECK_IDS.indexOf(id);
  }
  if (RUN_LAST.test(id)) return 1000 + CHECK_IDS.indexOf(id);
  if (id.startsWith("DATA-")) return 100 + Number(id.slice(5));
  const secrets = ["SEC-01", "SEC-03"].indexOf(id);
  if (secrets !== -1) return 200 + secrets;
  const harm = HARM_ORDER.indexOf(id);
  if (harm !== -1) return 300 + harm;
  return 500 + CHECK_IDS.indexOf(id);
}

export function summaryLine(
  r: Pick<ScanResult, "ranked" | "checksFine"> & {
    promises?: readonly PromiseResult[];
    tripwireProblems?: number;
    huntPending?: number;
  },
): string {
  const parts = [
    `${r.ranked.fixNow.length} fix now`,
    `${r.ranked.needsAnswer.length} need${r.ranked.needsAnswer.length === 1 ? "s" : ""} your answer`,
    `${r.ranked.worthALook.length} worth a look`,
    `${r.ranked.later.length} later`,
    `${r.ranked.ignored.length} ignored`,
    `${r.checksFine.length} checks fine`,
  ];
  const promises = promiseSummary(r.promises ?? []);
  if (promises) parts.push(promises);
  if (r.huntPending)
    parts.push(`hunt: ${r.huntPending} need${r.huntPending === 1 ? "s" : ""} your answer`);
  if (r.tripwireProblems)
    parts.push(`${r.tripwireProblems} tripwire problem${r.tripwireProblems === 1 ? "" : "s"}`);
  return `Himaya engine: ${parts.join(" · ")}`;
}

/** Builds the scan context for a project folder. Exposed for tests and other commands. */
export function createContext(
  rootArg: string,
  options: ScanOptions,
): { ctx: ScanContext; dispose: () => Promise<void>; schemaStarted: () => boolean } {
  const root = resolve(rootArg);
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new ScanError(`Not a folder: ${rootArg}`);
  const { files, notes } = walkProject(root);
  const read = createTextReader();
  const discovered = discover(files, read);
  const profile = loadProfile(files, read);
  const byPath = new Map(files.map((f) => [f.path, f] as const));

  let code: CodeModel | null = null;
  // Code that never runs in the app (tests, mocks, stories) is left out of the code model: findings
  // there wouldn't be real, and a very large test folder could exhaust memory. Past MAX_CODE_FILES
  // the rest is left out too, and the report says so.
  const codeFiles = (): ProjectFile[] => {
    const app = files.filter((f) => !isTestCode(f.path));
    const codeCount = app.filter((f) => CODE_PATH.test(f.path)).length;
    if (codeCount <= MAX_CODE_FILES) return app;
    // Over the limit: routes and server functions first, then the rest.
    notes.push({
      kind: "code-limit",
      message: `This project has ${codeCount} code files; Himaya read the first ${MAX_CODE_FILES} and skipped the rest, so code checks may miss something there.`,
    });
    const keep = new Set(
      app
        .filter((f) => CODE_PATH.test(f.path))
        .sort((a, b) => Number(ROUTABLE.test(b.path)) - Number(ROUTABLE.test(a.path)))
        .slice(0, MAX_CODE_FILES)
        .map((f) => f.path),
    );
    return app.filter((f) => !CODE_PATH.test(f.path) || keep.has(f.path));
  };
  let schemaPromise: Promise<Schema | null> | null = null;
  const ctx: ScanContext = {
    root,
    files,
    notes,
    read,
    discovered,
    profile,
    options,
    knownSecrets: [],
    onlineChecksRun: [],
    file: (p) => byPath.get(p),
    text: (p) => {
      const f = byPath.get(p);
      return f ? read(f) : null;
    },
    code: () => {
      // Supabase edge functions are server code (Deno); in a Vite app everything under src/ runs
      // in the browser (it has no "use client" markers).
      code ??= buildCodeModel(
        codeFiles(),
        read,
        (f: ProjectFile) => !f.gitignored,
        (p) =>
          discovered.vite.present &&
          /^src\//.test(p) &&
          // Server-style files that some Vite setups keep under src/.
          !/(^|\/)(server|api)\/|\.server\.[cm]?[jt]sx?$|\+server\.[jt]s$/.test(p),
      );
      return code;
    },
    schema: () => {
      schemaPromise ??= (async () => {
        const migrations = discovered.supabase.migrations
          .map((p) => ({ path: p, text: ctx.text(p) }))
          .filter((m): m is { path: string; text: string } => m.text !== null);
        if (migrations.length === 0) return null;
        try {
          const schema = await loadSchema(migrations);
          notes.push(...schemaNotes(schema));
          return schema;
        } catch (e) {
          notes.push({
            kind: "schema-failed",
            message: `Database checks were skipped: the migrations couldn't be loaded (${oneLine(e instanceof Error ? e.message : String(e), 120)}).`,
          });
          return null;
        }
      })();
      return schemaPromise;
    },
  };
  return {
    ctx,
    schemaStarted: () => schemaPromise !== null,
    dispose: async () => {
      if (schemaPromise) {
        const s = await schemaPromise.catch(() => null);
        await s?.close();
      }
    },
  };
}

/**
 * The notes a loaded schema adds to the scan. Migrations cut short by their time limit also add a
 * "time-limit" note: the database checks saw only part of the app, so the CI gate must not pass.
 */
export function schemaNotes(
  schema: Pick<Schema, "skipped" | "problems" | "incomplete">,
): ScanNote[] {
  const out: ScanNote[] = schema.skipped.map((s) => ({
    kind: "migration-skipped",
    message: `A migration statement was skipped: ${s.reason}`,
    file: `${s.file}:${s.line}`,
  }));
  if (schema.skipped.some((s) => s.reason === MIGRATION_TIME_LIMIT))
    out.push({
      kind: "time-limit",
      message: "Migration time limit reached; the database checks saw only part of the schema.",
    });
  if (schema.skipped.some((s) => s.himaya))
    out.push({
      kind: "schema-incomplete",
      message:
        "Himaya's own database stopped while applying migrations; the database checks saw only part of the schema.",
    });
  for (const p of schema.problems) out.push({ kind: "schema-problem", message: p });
  for (const p of schema.incomplete) out.push({ kind: "schema-incomplete", message: p });
  return out;
}

function openForFixNow(root: string, items: readonly RankedItem[]): Record<string, OpenFor> {
  const out: Record<string, OpenFor> = {};
  for (const i of items) {
    const f = i.findings[0];
    if (!f || !/^(DATA|SEC)-/.test(f.checkId)) continue;
    const o = openSince(root, f.location.file, f.location.line);
    if (o) out[f.id] = o;
  }
  return out;
}

function tripwireStatus(ctx: ScanContext): { set: number; problems: string[] } {
  const r = readRecord(ctx.root);
  if (!r) return { set: 0, problems: [] };
  const byPath = new Map(ctx.files.map((f) => [f.path, f]));
  const read = (p: string) => {
    const f = byPath.get(p);
    return f ? ctx.read(f) : null;
  };
  return { set: r.decoys.length + r.lures.length, problems: tripwireProblems(r, read, ctx.files) };
}

export async function scan(
  rootArg: string,
  options: ScanOptions = { online: false },
): Promise<ScanResult> {
  const started = Date.now();
  const { ctx, dispose, schemaStarted } = createContext(rootArg, options);
  try {
    const d = ctx.discovered;
    const packs: PackRun[] = [];
    const findings: Finding[] = [];
    const checksRun: string[] = [];
    const checksFine: string[] = [];
    const attempted = new Set<string>();
    const wanted = options.checks ? new Set(options.checks) : null;

    // Every applicable check, then run in order of importance (repository facts first, then
    // database rules, then the other secret checks, then the harm order; hardening last), so a
    // slow app that hits the time limit loses its least important checks, not its most important
    // ones. Repository facts are never skipped (see timeLimitApplies).
    const queue: {
      pack: (typeof PACKS)[number];
      run: PackRun;
      check: (typeof PACKS)[number]["checks"][number];
    }[] = [];
    for (const pack of PACKS) {
      if (!pack.appliesTo(d)) {
        packs.push({
          id: pack.id,
          label: pack.label,
          ran: false,
          reason: pack.skipReason,
          checks: [],
        });
        continue;
      }
      const run: PackRun = { id: pack.id, label: pack.label, ran: true, checks: [] };
      packs.push(run);
      for (const check of pack.checks) {
        if (wanted && !wanted.has(check.id)) continue;
        // Packs can share a check (the payment checks serve Razorpay and Stripe): run it once.
        if (attempted.has(check.id)) continue;
        attempted.add(check.id);
        queue.push({ pack, run, check });
      }
    }
    queue.sort(
      (a, b) =>
        checkPriority(a.check.id, options.online) - checkPriority(b.check.id, options.online),
    );
    for (const { pack, run, check } of queue) {
      if (
        timeLimitApplies(check.id, options.online) &&
        Date.now() - started > (options.timeLimitMs ?? SCAN_TIME_LIMIT_MS)
      ) {
        ctx.notes.push({
          kind: "time-limit",
          message: `Scan time limit reached; ${check.id} was skipped.`,
        });
        continue;
      }
      try {
        const found = await check.run(ctx);
        // The Vite pack reuses the Next.js checks: its findings carry its own name.
        if (pack.id === "vite") for (const f of found) if (f.pack === "nextjs") f.pack = "vite";
        findings.push(...found);
        checksRun.push(check.id);
        run.checks.push(check.id);
        if (found.length === 0) checksFine.push(check.id);
      } catch (e) {
        ctx.notes.push({
          kind: "check-error",
          message: `${check.id} couldn't finish: ${oneLine(e instanceof Error ? e.message : String(e), 120)}`,
        });
      }
    }

    // A full scan reports the table count; a scan limited to some checks only builds the
    // database if one of those checks needed it.
    // Promises are part of every full scan (a scan limited to some checks skips them).
    const promised =
      options.checks && !options.promises
        ? { results: [], items: [], errors: [] }
        : await checkPromises(ctx, findings);
    const schema = options.checks && !schemaStarted() ? null : await ctx.schema();
    const ranked = rank([...findings, ...promised.items], ctx.profile);
    const partial = { ranked, checksFine };
    const tripwires = options.replay ? { set: 0, problems: [] } : tripwireStatus(ctx);
    const baseProfile = options.replay ? null : defaultBranchProfile(ctx.root);
    const fresh = newIgnoreEntries(baseProfile, ctx.profile);
    const freshAnswers = newIntendedAnswers(baseProfile, ctx.profile);
    for (const x of ranked.ignored)
      if (fresh.has(x.entry) || (x.entry.id !== undefined && freshAnswers.has(x.entry.id)))
        x.newOnBranch = true;
    return {
      root: ctx.root,
      stack: describeStack(d),
      packs,
      fileCount: ctx.files.length,
      tableCount: schema ? schema.tables.filter((t) => t.schema === "public").length : null,
      migrationNote:
        d.supabase.present && d.supabase.migrations.length === 0
          ? "No supabase/migrations folder: database checks were skipped. Export your schema with `supabase db pull` so Himaya can read it."
          : null,
      checksRun,
      checksRequested: options.checks ? [...options.checks] : null,
      checksFine,
      findings,
      ranked,
      notes: ctx.notes,
      profileErrors: [...ctx.profile.errors, ...promised.errors],
      promises: promised.results,
      ignoreChanges: ignoreChanges(baseProfile, ctx.profile),
      promiseChanges: promiseChanges(baseProfile, ctx.profile),
      platformChecklist: platformChecklist(ctx.profile.builder),
      accessGate: ctx.profile.accessGate ?? null,
      tripwires,
      openFor: options.checks || options.replay ? {} : openForFixNow(ctx.root, ranked.fixNow),
      guardOn: guardInstalled(ctx.root),
      guardIgnored: ctx.profile.guardIgnore.map((g) => ({ rule: g.rule, reason: g.reason })),
      surfaces: {
        aiSdks: [...d.aiSdks],
        npm: d.packageJson !== null,
        unreadManifests: unreadManifests(ctx.files, d.packageJson !== null),
        usesAi: d.aiSdks.length > 0 || (!options.checks && aiFound(ctx)),
      },
      online: options.online,
      onlineChecksRun: [...new Set(ctx.onlineChecksRun)],
      summaryLine: summaryLine({
        ...partial,
        promises: promised.results,
        tripwireProblems: tripwires.problems.length,
        huntPending: options.replay ? 0 : pendingHunt(ctx.root, ctx.profile),
      }),
      durationMs: Date.now() - started,
    };
  } finally {
    await dispose();
  }
}

/** The AI checks' own test for "uses AI"; a project whose code can't be read counts as unknown (false). */
function aiFound(ctx: ScanContext): boolean {
  try {
    return usesAi(ctx);
  } catch {
    return false;
  }
}

/** Manifests the deep checks don't read (by path, a few at most), for saying what wasn't checked. */
function unreadManifests(files: readonly ProjectFile[], rootRead: boolean): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (f.gitignored || /(^|\/)node_modules\//.test(f.path) || !MANIFEST_FILE.test(f.path))
      continue;
    if (f.path === "package.json" && rootRead) continue;
    out.push(f.path);
  }
  return out.sort().slice(0, 5);
}

/**
 * Reads .claude/settings.json for Guard's two entries: a regular file only, never a link, and
 * never outside the project (a linked .claude folder pointing elsewhere counts as no Guard).
 */
function guardInstalled(root: string): boolean {
  const path = join(root, ".claude", "settings.json");
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > 1_000_000) return false;
    const rel = relative(realpathSync(root), realpathSync(path));
    if (rel.startsWith("..") || isAbsolute(rel)) return false;
    const parsed = parseJsonc(readFileSync(path, "utf8"));
    return parsed.ok && isRecord(parsed.value) && hasGuard(parsed.value.hooks);
  } catch {
    return false;
  }
}
