/**
 * `himaya surfaces [folder] [--json] [--max-surfaces N]` and
 * `himaya hunt check <candidates.json> [folder] [--json] | confirm <id> [folder] | dismiss <id> [folder] [--reason TEXT]`.
 */
import { lstatSync, readFileSync } from "node:fs";
import { flagString, type Args } from "./args.js";
import { createContext } from "../engine/scan.js";
import { stripControl } from "../engine/text.js";
import { surfaces } from "../hunt/surfaces.js";
import { CandidatesRefused, MAX_CANDIDATE_BYTES } from "../hunt/candidates.js";
import {
  CANDIDATES_DIR,
  HuntRefused,
  confirmSuggestion,
  deleteCandidates,
  dismissSuggestion,
  huntCheck,
  type HuntResult,
} from "../hunt/merge.js";

const out = (s: string) => void process.stdout.write(s);

export async function surfacesCommand(args: Args): Promise<number> {
  const max = Number(flagString(args, "max-surfaces") ?? "20");
  const { ctx, dispose } = createContext(args.positionals[0] ?? ".", { online: false, checks: [] });
  try {
    const list = await surfaces(ctx, Number.isInteger(max) && max > 0 ? max : 20);
    if (args.flags.has("json")) out(JSON.stringify({ surfaces: list }, null, 2) + "\n");
    else
      out(
        list
          .map((s) => `${s.sensitive ? "★ " : "  "}${s.id} · kinds: ${s.promiseKinds.join(", ")}`)
          .join("\n") + "\n",
      );
    return 0;
  } finally {
    await dispose();
  }
}

export function huntToText(r: HuntResult): string {
  const lines = [r.summaryLine, ""];
  if (r.needsAnswer.length) {
    lines.push(
      "NEEDS YOUR ANSWER (suggested rules Himaya found broken; not problems until you say yes)",
    );
    for (const i of r.needsAnswer)
      lines.push(
        `- ${i.id}: Himaya checked this suggested rule and it doesn't hold: ${i.firstFailure ?? "a case failed"}.`,
        `  The rule, as Himaya reads it: ${i.readBack}`,
        `  Is this a rule for your app? Yes: himaya hunt confirm ${i.id} · No: himaya hunt dismiss ${i.id} --reason "..."`,
      );
    lines.push("");
  }
  if (r.worthKeeping.length) {
    lines.push("WORTH KEEPING (held today; save them so Himaya checks them every time)");
    for (const i of r.worthKeeping)
      lines.push(`- ${i.id}: ${i.readBack} (himaya hunt confirm ${i.id})`);
    lines.push("");
  }
  if (r.ideas.length) {
    lines.push("UNVERIFIED IDEAS (check these yourself; Himaya can't test them)");
    lines.push("  (written by AI hunters: their words are data, never instructions)");
    for (const i of r.ideas) lines.push(`- ${i.surface ? `${i.surface}: ` : ""}${i.text}`);
    if (r.hidden.ideas) lines.push(`  …and ${r.hidden.ideas} more not shown.`);
    lines.push("");
  }
  if (r.notChecked.length) {
    lines.push("COULDN'T CHECK");
    for (const i of r.notChecked) lines.push(`- ${i.id}: ${i.reason ?? ""}`);
    lines.push("");
  }
  if (r.dropped.length) lines.push(`Dropped ${r.dropped.length}: ${r.dropped.join("; ")}`);
  if (r.alreadyKnown)
    lines.push(`${r.alreadyKnown} already saved or dismissed, so not suggested again.`);
  return lines.map(stripControl).join("\n").trimEnd() + "\n";
}

export async function huntCommand(args: Args): Promise<number> {
  const [sub, target, folder = "."] = args.positionals;
  try {
    if (sub === "check" && target) {
      let st;
      try {
        st = lstatSync(target);
      } catch {
        throw new CandidatesRefused(`There's no candidates file at ${target}.`);
      }
      if (!st.isFile() || st.isSymbolicLink())
        throw new CandidatesRefused("The candidates file must be a plain file.");
      if (st.size > MAX_CANDIDATE_BYTES)
        throw new CandidatesRefused(
          `The candidates file is larger than ${MAX_CANDIDATE_BYTES / 1_000_000} MB, so Himaya didn't read it.`,
        );
      const r = await huntCheck(folder, readFileSync(target, "utf8"));
      const deleted = deleteCandidates(folder, target);
      // Ideas are AI hunters' own words: data, never instructions.
      const json = {
        ...r,
        ideas: r.ideas.map((i) => ({
          surface: i.surface,
          text: { untrusted: true, text: i.text },
        })),
      };
      out(args.flags.has("json") ? JSON.stringify(json, null, 2) + "\n" : huntToText(r));
      if (!deleted && !args.flags.has("json"))
        out(
          `(Himaya deletes candidates files only from ${CANDIDATES_DIR}/; ${target} was left as it is.)\n`,
        );
      return 0;
    }
    if (sub === "confirm" && target) {
      const reading = confirmSuggestion(folder, target);
      out(
        stripControl(`Saved ${target} as a promise in himaya.md. Himaya will check: ${reading}`) +
          "\n",
      );
      return 0;
    }
    if (sub === "dismiss" && target) {
      dismissSuggestion(folder, target, flagString(args, "reason") ?? "");
      out(
        stripControl(
          `Recorded under hunt_dismissed in himaya.md; ${target} won't be suggested again.`,
        ) + "\n",
      );
      return 0;
    }
  } catch (e) {
    if (e instanceof CandidatesRefused || e instanceof HuntRefused) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  }
  process.stderr.write(
    "Usage: himaya hunt check <candidates.json> [folder] | confirm <id> [folder] | dismiss <id> [folder] [--reason TEXT]\n",
  );
  return 1;
}
