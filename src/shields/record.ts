/**
 * The record of active shields (.himaya/shields-record.json): which advisories, when each was added,
 * how it is wired, and the hashes of the files and engine suites Himaya wrote. Read by the scan and
 * the shield commands; nothing here runs project code.
 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, parseJson } from "../engine/configs.js";

export const SHIELDS_RECORD = ".himaya/shields-record.json";
export const SUITE_DIR = ".himaya/shield-suites";

export type Wiring =
  | { kind: "middleware"; file: string; created: boolean; replacedTripwire: boolean }
  | { kind: "route"; file: string; route: string };

export type ShieldRecord = {
  format: 1;
  shields: { advisory: string; added: string; wiring: Wiring }[];
  /** Files Himaya wrote whole, with the hash of what it wrote. */
  files: Record<string, string>;
  /** Engine-owned suite files, by advisory, with their hashes. */
  suites: Record<string, string>;
};

const str = (x: unknown) => (typeof x === "string" ? x : "");

/** A file's text, or null when it is missing or a link (links are never followed). */
export const readText = (root: string, p: string): string | null => {
  const abs = join(root, p);
  return existsSync(abs) && !lstatSync(abs).isSymbolicLink() ? readFileSync(abs, "utf8") : null;
};

export function readShieldRecord(root: string): ShieldRecord | null {
  const text = readText(root, SHIELDS_RECORD);
  const parsed = text === null ? null : parseJson(text);
  if (!parsed?.ok || !isRecord(parsed.value)) return null;
  const v = parsed.value;
  const strings = (x: unknown): Record<string, string> =>
    isRecord(x)
      ? Object.fromEntries(
          Object.entries(x).filter((e): e is [string, string] => typeof e[1] === "string"),
        )
      : {};
  const shields = (Array.isArray(v.shields) ? (v.shields as unknown[]) : [])
    .filter(isRecord)
    .flatMap((s) => {
      const w = isRecord(s.wiring) ? s.wiring : {};
      const wiring: Wiring | null =
        w.kind === "middleware"
          ? {
              kind: "middleware",
              file: str(w.file),
              created: w.created === true,
              replacedTripwire: w.replacedTripwire === true,
            }
          : w.kind === "route"
            ? { kind: "route", file: str(w.file), route: str(w.route) }
            : null;
      return wiring && str(s.advisory)
        ? [{ advisory: str(s.advisory), added: str(s.added), wiring }]
        : [];
    });
  return { format: 1, shields, files: strings(v.files), suites: strings(v.suites) };
}
