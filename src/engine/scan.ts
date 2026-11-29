/** Runs a scan: discover the project, run the packs that apply, rank, and summarise. */
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createTextReader, walkProject, type ProjectFile } from "./files.js";
import { discover, describeStack } from "./discover.js";
import { loadProfile } from "./profile.js";
import { buildCodeModel, type CodeModel } from "./project.js";
import { loadSchema, type Schema } from "./schema.js";
import type { ScanContext, ScanOptions } from "./context.js";
import type { Finding } from "./finding.js";
import type { PackRun } from "./packs.js";
import { rank, type Ranked } from "./rank.js";
import { PACKS } from "../packs/index.js";
import { checkPromises, promiseSummary, type PromiseResult } from "../promises/check.js";
import { promiseChanges } from "../promises/changes.js";
import { readRecord, tripwireProblems } from "../tripwires/manager.js";
import { openSince, type OpenFor } from "../history/since.js";
import { pendingHunt } from "../hunt/merge.js";
import type { RankedItem } from "./rank.js";
import { oneLine } from "./text.js";

export const SCAN_TIME_LIMIT_MS = 60_000;

export type ScanResult = {
  root: string;
  stack: string[];
  packs: PackRun[];
  fileCount: number;
  tableCount: number | null;
  migrationNote: string | null;
  checksRun: string[];
  checksFine: string[];
  findings: Finding[];
  ranked: Ranked;
  notes: { kind: string; message: string; file?: string }[];
  profileErrors: string[];
  /** The owner's promises and what happened to each (empty when there are none). */
  promises: PromiseResult[];
  /** Promises added, changed or removed on this branch: reported first, in every format. */
  promiseChanges: string[];
  /** For data and secrets Fix now items, how long the line behind them has been there (git). */
  openFor: Record<string, OpenFor>;
  /** Tripwires set in this app (decoys and lures) and anything wrong with them. */
  tripwires: { set: number; problems: string[] };
  /** Guard red lines the owner switched off in himaya.md, each with its reason. */
  guardIgnored: { rule: string; reason: string }[];
  online: boolean;
  /** Checks that actually used the network (only with --online). */
  onlineChecksRun: string[];
  summaryLine: string;
  durationMs: number;
};

export class ScanError extends Error {}

export function summaryLine(
  r: Pick<ScanResult, "ranked" | "checksFine"> & {
    promises?: readonly PromiseResult[];
    tripwireProblems?: number;
    huntPending?: number;
  },
): string {
  const parts = [
    `${r.ranked.fixNow.length} fix now`,
    `${r.ranked.nextUp.length} next up`,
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
        files,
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
          for (const s of schema.skipped) {
            notes.push({
              kind: "migration-skipped",
              message: `A migration statement was skipped: ${s.reason}`,
              file: `${s.file}:${s.line}`,
            });
          }
          for (const p of schema.problems) notes.push({ kind: "schema-problem", message: p });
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
        if (Date.now() - started > SCAN_TIME_LIMIT_MS) {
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
      checksFine,
      findings,
      ranked,
      notes: ctx.notes,
      profileErrors: [...ctx.profile.errors, ...promised.errors],
      promises: promised.results,
      promiseChanges: options.checks || options.replay ? [] : promiseChanges(ctx.root, ctx.profile),
      tripwires,
      openFor: options.checks || options.replay ? {} : openForFixNow(ctx.root, ranked.fixNow),
      guardIgnored: ctx.profile.guardIgnore.map((g) => ({ rule: g.rule, reason: g.reason })),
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
