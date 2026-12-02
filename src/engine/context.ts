/** Everything a check may look at during one scan. Built once; heavy parts load lazily. */
import type { Discovered } from "./discover.js";
import type { ProjectFile, ScanNote, TextReader } from "./files.js";
import type { Profile } from "./profile.js";
import type { CodeModel } from "./project.js";
import type { Schema } from "./schema.js";
import type { Transport } from "../net/registry.js";
import type { ShieldDefinition } from "../shields/schema.js";

export type ScanOptions = {
  online: boolean;
  /** Run only these checks (ask mode). */
  checks?: readonly string[];
  /** Check promises even when `checks` limits the scan (the time machine needs both). */
  promises?: boolean;
  /** Which promise kinds to check (the time machine checks database and code halves apart). */
  promiseKinds?: "database" | "code";
  /** A replay of an old commit: skip everything that reads this folder's own git history. */
  replay?: boolean;
  /** How --online reaches the npm registry; tests pass a mock so they never touch the network. */
  transport?: Transport;
  /** Extra shield definitions (tests use the fixture-only HIMAYA-FIXTURE-SHIELD-1). */
  shields?: readonly ShieldDefinition[];
  /** A shorter time limit, in milliseconds (tests check what a cut-short scan keeps). */
  timeLimitMs?: number;
};

export type ScanContext = {
  root: string;
  files: readonly ProjectFile[];
  notes: ScanNote[];
  read: TextReader;
  discovered: Discovered;
  profile: Profile;
  options: ScanOptions;
  file(path: string): ProjectFile | undefined;
  text(path: string): string | null;
  /** The ts-morph model of the app's code (Next.js app and shared code). */
  code(): CodeModel;
  /** The database schema from migrations, or null when there are none. */
  schema(): Promise<Schema | null>;
  /** Secret values known to this scan, masked wherever they appear in output. */
  knownSecrets: string[];
  /** Checks that used the network in this scan (only with --online), for the report label. */
  onlineChecksRun: string[];
};
