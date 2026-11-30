/** A tiny argument parser: positionals, --flag, --key value and --key=value. */
export type Args = { positionals: string[]; flags: Map<string, string | true> };

export function parseArgs(argv: readonly string[]): Args {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  const valued = new Set([
    "checks",
    "fail-on",
    "since",
    "base",
    "head",
    "reviews",
    "max-surfaces",
    "test",
    "run",
    "replay",
    "brief",
    "lure",
    "reason",
    "together",
    "owner",
    "only",
    "author",
    "sarif-file",
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) flags.set(a.slice(2, eq), a.slice(eq + 1));
      else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (valued.has(key) && next !== undefined && !next.startsWith("--")) {
          flags.set(key, next);
          i++;
        } else flags.set(key, true);
      }
    } else positionals.push(a);
  }
  return { positionals, flags };
}

export function flagString(args: Args, key: string): string | undefined {
  const v = args.flags.get(key);
  return typeof v === "string" ? v : undefined;
}
