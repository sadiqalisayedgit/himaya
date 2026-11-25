/** `himaya history [folder] [--json] [--report] [--since YYYY-MM-DD] [--authors]`. */
import { relative } from "node:path";
import { flagString, type Args } from "./args.js";
import { createContext } from "../engine/scan.js";
import { NoHistory, history } from "../history/replay.js";
import {
  ReportRefused,
  historyToJson,
  historyToText,
  writeExposureReport,
} from "../history/report.js";

export async function historyCommand(args: Args): Promise<number> {
  const folder = args.positionals[0] ?? ".";
  const sinceText = flagString(args, "since");
  const since = sinceText ? new Date(sinceText) : undefined;
  if (since && Number.isNaN(since.getTime())) {
    process.stderr.write("--since needs a date such as 2026-01-31.\n");
    return 1;
  }
  const { ctx, dispose } = createContext(folder, { online: false });
  try {
    const r = await history(ctx.root, ctx.profile, since ? { since } : {});
    const authors = args.flags.has("authors");
    process.stdout.write(
      args.flags.has("json") ? historyToJson(r, { authors }) + "\n" : historyToText(r, { authors }),
    );
    if (args.flags.has("report")) {
      const path = writeExposureReport(ctx.root, r, { authors });
      process.stdout.write(
        `Wrote ${relative(process.cwd(), path) || path} (kept out of git by .gitignore).\n`,
      );
    }
    return 0;
  } catch (e) {
    if (e instanceof NoHistory || e instanceof ReportRefused) {
      process.stdout.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  } finally {
    await dispose();
  }
}
