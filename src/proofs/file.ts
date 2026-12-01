/**
 * Proof files (ARCHITECTURE: Proving fixes, part 5 "Integrity"). The engine writes
 * `tests/himaya/<check-id>.test.ts` with the proof's data in it, and records the file's hash in
 * `.himaya/proofs.json`. `verify` never runs this file: it reads the data line, checks the hash,
 * and regenerates the data from the default branch to compare. The file stays in the project after
 * the fix merges, so the owner's own test run keeps checking it.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha256 } from "../engine/hash.js";
import { isRecord, parseJson } from "../engine/configs.js";
import type { Json, ProofData } from "./types.js";

export const PROOF_DIR = "tests/himaya";
export const PROOFS_RECORD = ".himaya/proofs.json";
const DATA_LINE = "// himaya-proof-data: ";

/** The proof file's path for a check ("DATA-01") or a promise ("PROMISE:items-private"). */
export function proofPath(key: string): string {
  const promise = /^PROMISE:(.+)$/.exec(key);
  const name = promise ? `promise-${promise[1] ?? ""}` : key;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(name)) throw new Error(`Bad proof name ${name}`);
  return `${PROOF_DIR}/${name}.test.ts`;
}

/** The file the engine writes for a proof: a test the owner's own runner can run later. */
export function renderProof(key: string, title: string, data: ProofData): string {
  const json = JSON.stringify(data);
  return [
    "/**",
    ` * Himaya proof for ${key}: ${title.replace(/\*\//g, "* /")}.`,
    " *",
    " * Written by Himaya. Don't edit this file: `himaya verify` refuses to run once it has been changed.",
    ` * To add your own tests, put them in ${proofPath(key).replace(/^tests\/himaya\//, "tests/himaya-extra/")}.`,
    " * Besides the attack tests named here, `himaya verify` runs held-out variants it picks at random.",
    " */",
    `${DATA_LINE}${json}`,
    'import { describe, expect, it } from "vitest";',
    'import { proofCase } from "himaya/proof";',
    "",
    `const proof = ${JSON.stringify(data, null, 2)} as const;`,
    "",
    `describe(${JSON.stringify(`Himaya proof ${key}`)}, () => {`,
    "  for (const name of [...proof.core, ...proof.legit])",
    "    it(name, async () => {",
    "      expect(await proofCase(proof, name)).toBe(true);",
    "    });",
    "});",
    "",
  ].join("\n");
}

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x): x is string => typeof x === "string") ? v : null;

function isJson(v: unknown): v is Json {
  if (v === null || ["boolean", "number", "string"].includes(typeof v)) return true;
  if (Array.isArray(v)) return v.every(isJson);
  return isRecord(v) && Object.values(v).every(isJson);
}

/** The data line of a proof file, validated; null when it's missing or malformed. */
export function parseProof(text: string): ProofData | null {
  const line = text.split("\n").find((l) => l.startsWith(DATA_LINE));
  if (!line) return null;
  const parsed = parseJson(line.slice(DATA_LINE.length));
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const v = parsed.value;
  const findings = strings(v.findings);
  const core = strings(v.core);
  const legit = strings(v.legit);
  if (
    v.format !== 1 ||
    typeof v.check !== "string" ||
    !findings ||
    !core ||
    !legit ||
    typeof v.heldOutPool !== "number" ||
    !isJson(v.params)
  )
    return null;
  return {
    format: 1,
    check: v.check,
    findings,
    params: v.params,
    core,
    legit,
    heldOutPool: v.heldOutPool,
  };
}

export type ProofRecord = { format: 1; proofs: Record<string, { file: string; sha256: string }> };

const readPlain = (root: string, rel: string): string | null => {
  const abs = join(root, rel);
  return existsSync(abs) && lstatSync(abs).isFile() ? readFileSync(abs, "utf8") : null;
};

export function readProofRecord(root: string): ProofRecord {
  const text = readPlain(root, PROOFS_RECORD);
  const parsed = text === null ? null : parseJson(text);
  const out: ProofRecord = { format: 1, proofs: {} };
  if (!parsed?.ok || !isRecord(parsed.value) || !isRecord(parsed.value.proofs)) return out;
  for (const [k, v] of Object.entries(parsed.value.proofs))
    if (isRecord(v) && typeof v.file === "string" && typeof v.sha256 === "string")
      out.proofs[k] = { file: v.file, sha256: v.sha256 };
  return out;
}

/** Writes the proof file and its hash (never through a link). Returns the paths written. */
export function writeProof(root: string, key: string, text: string): string[] {
  const rel = proofPath(key);
  const record = readProofRecord(root);
  record.proofs[key] = { file: rel, sha256: sha256(text) };
  for (const [p, body] of [
    [rel, text],
    [PROOFS_RECORD, JSON.stringify(record, null, 2) + "\n"],
  ] as const) {
    const abs = join(root, p);
    if (existsSync(abs) && lstatSync(abs).isSymbolicLink())
      throw new Error(`Refusing to write through a link: ${p}`);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return [rel, PROOFS_RECORD];
}

/** The committed proof file and whether it matches its recorded hash. */
export function readProof(
  root: string,
  key: string,
): { text: string | null; hashOk: boolean; recorded: boolean } {
  const rel = proofPath(key);
  const text = readPlain(root, rel);
  const entry = readProofRecord(root).proofs[key];
  return {
    text,
    recorded: entry !== undefined,
    hashOk:
      text !== null && entry !== undefined && entry.file === rel && entry.sha256 === sha256(text),
  };
}
