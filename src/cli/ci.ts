/**
 * `himaya ci [folder] [--only security|protected-files|access-changes] [--base REF] [--head REF]
 *  [--reviews FILE] [--author LOGIN] [--sarif-file FILE] [--json] | --comment`.
 * Exit 0 when every check run passes, 1 when one blocks, 2 for a usage problem.
 */
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { flagString, type Args } from "./args.js";
import {
  CI_CHECKS,
  CiRefused,
  accessChanges,
  consequenceComment,
  outcomeText,
  protectedFiles,
  resolveSides,
  reviewsFrom,
  security,
  type CheckOutcome,
  type CiCheck,
} from "../ci/run.js";
import { defaultBaseCommit } from "../diff/run.js";
import { resolveCommit } from "../diff/snapshot.js";
import { toSarif } from "../report/sarif.js";
import { VERSION } from "../version.js";
import { CI_TEXT } from "../copy/ci.js";
import { stripControl } from "../engine/text.js";

export async function ciCommand(args: Args): Promise<number> {
  const root = args.positionals[0] ?? ".";
  const only = flagString(args, "only");
  if (only !== undefined && !(CI_CHECKS as readonly string[]).includes(only)) {
    process.stderr.write(CI_TEXT.badOnly + "\n");
    return 2;
  }
  try {
    const baseRef = flagString(args, "base") ?? defaultBaseCommit(root);
    if (!baseRef) throw new CiRefused(CI_TEXT.noBase);
    const { base, head } = resolveSides(root, baseRef, flagString(args, "head") ?? "HEAD");
    if (args.flags.has("comment")) {
      process.stdout.write(await consequenceComment(root, base, head));
      return 0;
    }
    const reviewsPath = flagString(args, "reviews");
    let reviews = null;
    if (reviewsPath !== undefined) {
      if (!existsSync(reviewsPath) || !lstatSync(reviewsPath).isFile())
        throw new CiRefused(CI_TEXT.noReviews);
      if (flagString(args, "author") === undefined) throw new CiRefused(CI_TEXT.needAuthor);
      reviews = reviewsFrom(readFileSync(reviewsPath, "utf8"));
      if (!reviews) throw new CiRefused(CI_TEXT.badReviews);
    }
    const input = { root, base, head, reviews, author: flagString(args, "author") ?? "" };
    const run = (only ? [only] : CI_CHECKS) as CiCheck[];
    const outcomes: CheckOutcome[] = [];
    for (const check of run) {
      if (check === "security") {
        // The scan reads the files that are checked out, so they must be the head's.
        if (resolveCommit(root, "HEAD") !== head)
          throw new CiRefused(CI_TEXT.headNotCheckedOut(head));
        const { outcome, result } = await security(root);
        const sarif = flagString(args, "sarif-file");
        if (sarif !== undefined) {
          if (existsSync(sarif) && lstatSync(sarif).isSymbolicLink())
            throw new CiRefused(CI_TEXT.isLink(stripControl(sarif)));
          writeFileSync(sarif, toSarif(result, VERSION) + "\n");
        }
        outcomes.push(outcome);
      } else if (check === "protected-files") outcomes.push(protectedFiles(input));
      else outcomes.push(await accessChanges(input));
    }
    process.stdout.write(
      args.flags.has("json")
        ? JSON.stringify({ passed: outcomes.every((o) => o.passed), checks: outcomes }, null, 2) +
            "\n"
        : outcomes.map(outcomeText).join("\n"),
    );
    return outcomes.every((o) => o.passed) ? 0 : 1;
  } catch (e) {
    if (e instanceof CiRefused) {
      process.stderr.write(`${e.message}\n`);
      return 2;
    }
    throw e;
  }
}
