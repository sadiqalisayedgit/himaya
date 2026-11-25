/** Everything a check may look at during one scan. Built once; heavy parts load lazily. */
import type { Discovered } from "./discover.js";
import type { ProjectFile, ScanNote, TextReader } from "./files.js";
import type { Profile } from "./profile.js";
import type { CodeModel } from "./project.js";
import type { Schema } from "./schema.js";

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
};
