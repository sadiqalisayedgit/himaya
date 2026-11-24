/** Everything a check may look at during one scan. Built once; heavy parts load lazily. */
import { join } from "node:path";
import { readFileSync } from "node:fs";
import type { Discovered } from "./discover.js";
import type { ProjectFile, ScanNote, TextReader } from "./files.js";
import type { Profile } from "./profile.js";
import type { CodeModel } from "./project.js";
import type { Schema } from "./schema.js";

export type ScanOptions = {
  online: boolean;
  /** Run only these checks (ask mode). */
  checks?: readonly string[];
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

export function readRootFile(root: string, path: string): string | null {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch {
    return null;
  }
}
