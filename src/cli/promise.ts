/** `himaya promise list | check | explain <id> | template` (docs/PROMISES.md: Commands). */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Args } from "./args.js";
import { scan } from "../engine/scan.js";
import { parseProfile, PROFILE_FILE } from "../engine/profile.js";
import { stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";
import { parsePromises } from "../promises/schema.js";
import { readBack } from "../promises/readback.js";
import { PROMISE_STATUS, PROMISE_TEMPLATE, PROMISE_TEST } from "../copy/promises.js";

const USAGE =
  "Usage: himaya promise list|check [folder] [--json] · promise explain <id> [folder] · promise template\n";
const safe = (t: string) => maskSecrets(stripControl(t));

/** himaya.md as text, refusing links (it is read, never followed). */
function profileText(folder: string): string | null {
  const path = join(folder, PROFILE_FILE);
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > 1_000_000) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export async function promiseCommand(args: Args): Promise<number> {
  const [sub, ...rest] = args.positionals;
  const out = (s: string) => process.stdout.write(s);
  if (sub === "template") {
    out(PROMISE_TEMPLATE);
    return 0;
  }
  if (sub === "test") {
    const { testCodePromises } = await import("../proofs/promise-test.js");
    const results = await testCodePromises(rest[0] ?? ".");
    if (!results.length) out(PROMISE_TEST.none);
    for (const r of results)
      out(
        `${PROMISE_TEST.line(r.id, r.status, r.how, r.cases)}${r.firstFailure ? `: ${maskSecrets(stripControl(r.firstFailure))}` : ""}\n`,
      );
    return results.some((r) => r.status === "broken") ? 1 : 0;
  }
  if (sub === "explain") {
    const [id, folder = "."] = rest;
    if (!id) {
      process.stderr.write(USAGE);
      return 1;
    }
    const text = profileText(folder);
    if (text === null) {
      process.stderr.write(`There's no ${PROFILE_FILE} in ${folder}.\n`);
      return 1;
    }
    const { promises, errors } = parsePromises(parseProfile(text).promises);
    const p = promises.find((x) => x.id === id);
    if (!p) {
      process.stderr.write(
        safe(
          `There's no valid promise "${id}".${errors.length ? ` Problems: ${errors.join(" ")}` : ""}`,
        ) + "\n",
      );
      return 1;
    }
    out(safe(`${p.id} (${p.kind})\nHimaya will check: ${readBack(p)}\n`));
    return 0;
  }
  if (sub === "list" || sub === "check") {
    const result = await scan(rest[0] ?? ".", { online: false });
    if (args.flags.has("json")) {
      out(
        JSON.stringify(
          {
            summaryLine: result.summaryLine,
            promiseChanges: result.promiseChanges,
            promises: result.promises,
            errors: result.profileErrors,
          },
          null,
          2,
        ) + "\n",
      );
      return 0;
    }
    const lines: string[] = [result.summaryLine];
    for (const c of result.promiseChanges) lines.push(`⚠ ${c}`);
    for (const e of result.profileErrors) lines.push(`Profile problem: ${e}`);
    if (!result.promises.length)
      lines.push(`No promises in ${PROFILE_FILE} yet. See "himaya promise template".`);
    for (const p of result.promises) {
      const status = PROMISE_STATUS[p.status];
      if (sub === "list") {
        lines.push(`- ${p.id} (${p.kind}): ${status}`);
        continue;
      }
      lines.push("", `${p.id} (${p.kind}): ${status}${p.cases ? ` · ${p.cases} cases` : ""}`);
      lines.push(
        `  ${p.status === "kept" || p.status === "broken" ? "Himaya checked" : "Himaya would check"}: ${p.readBack}`,
      );
      if (p.firstFailure) lines.push(`  First failing case: ${p.firstFailure}.`);
      if (p.reason) lines.push(`  ${p.reason}`);
      if (p.mergedInto.length) lines.push(`  Part of: ${p.mergedInto.join(", ")}`);
    }
    out(lines.map(safe).join("\n") + "\n");
    return 0;
  }
  process.stderr.write(USAGE);
  return 1;
}
