/** `himaya diff [folder] [--base REF] [--head REF] [--json]`. */
import { flagString, type Args } from "./args.js";
import { DiffRefused, consequenceDiff } from "../diff/run.js";
import { diffToJson, diffToText } from "../diff/render.js";

export async function diffCommand(args: Args): Promise<number> {
  const folder = args.positionals[0] ?? ".";
  try {
    const r = await consequenceDiff(folder, flagString(args, "base"), flagString(args, "head"));
    process.stdout.write(
      args.flags.has("json")
        ? diffToJson(r.changes, r.unknown) + "\n"
        : diffToText(r.changes, r.unknown),
    );
    return 0;
  } catch (e) {
    if (e instanceof DiffRefused) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  }
}
