/**
 * A project folder as the proof engine reads it: the default branch copied into a temporary folder,
 * or the fix branch in the working tree. One scan context per tree, so the code model and the
 * database are built once and shared by the check re-run and every probe.
 */
import type { ScanContext } from "../engine/context.js";
import type { Finding } from "../engine/finding.js";
import type { Schema } from "../engine/schema.js";
import type { Profile } from "../engine/profile.js";
import { createContext } from "../engine/scan.js";
import { PACKS } from "../packs/index.js";
import { ignoreEntryFor } from "../engine/rank.js";

export class Tree {
  private made: { ctx: ScanContext; dispose: () => Promise<void> } | null = null;
  private runs = new Map<string, Promise<Finding[]>>();
  /** Things probe runners build once per tree (a transpiled copy of the code, a seeded world). */
  readonly cache = new Map<string, unknown>();
  private disposers: (() => Promise<void> | void)[] = [];

  constructor(
    readonly dir: string,
    /** What the tree is, for messages: "the default branch" or "the fix branch". */
    readonly label: string,
    /**
     * The owner's settings to use instead of this tree's own himaya.md. `verify` reads them from the
     * default branch: a fix branch can't ignore its own finding, change what counts as public, or
     * swap the test command (CLAUDE.md rules 12 and 16).
     */
    private readonly profileFrom?: () => Profile,
  ) {}

  get ctx(): ScanContext {
    this.made ??= (() => {
      const c = createContext(this.dir, { online: false });
      if (this.profileFrom) c.ctx.profile = this.profileFrom();
      return { ctx: c.ctx, dispose: c.dispose };
    })();
    return this.made.ctx;
  }

  text(path: string): string | null {
    return this.ctx.text(path);
  }

  schema(): Promise<Schema | null> {
    return this.ctx.schema();
  }

  /**
   * Re-runs one check across the whole tree (the sibling re-scan): every finding it reports, less
   * the ones the owner ignored with a reason. A check that can't run here reports nothing.
   */
  findings(checkId: string): Promise<Finding[]> {
    let p = this.runs.get(checkId);
    if (!p) {
      p = (async () => {
        const d = this.ctx.discovered;
        const out: Finding[] = [];
        for (const pack of PACKS) {
          if (!pack.appliesTo(d)) continue;
          const check = pack.checks.find((c) => c.id === checkId);
          if (!check) continue;
          out.push(...(await check.run(this.ctx)));
          break;
        }
        return out.filter((f) => ignoreEntryFor(f, this.ctx.profile) === null);
      })();
      this.runs.set(checkId, p);
    }
    return p;
  }

  /** Something to clean up with the tree (a temporary folder, a worker). */
  onDispose(fn: () => Promise<void> | void): void {
    this.disposers.push(fn);
  }

  async dispose(): Promise<void> {
    for (const fn of this.disposers.splice(0).reverse()) await fn();
    if (this.made) await this.made.dispose();
    this.made = null;
  }
}
