#!/usr/bin/env node
/**
 * Himaya command-line entry point. `himaya guard` runs before every edit the user's coding agent
 * makes, so it loads only Guard (no code model, no database); everything else loads main.ts.
 */
const argv = process.argv.slice(2);

async function run(): Promise<number> {
  if (argv[0] === "guard") {
    try {
      if (argv[1] === "--stop") {
        const { stopMain } = await import("../guard/stop.js");
        process.exit(await stopMain());
      }
      const { guardMain } = await import("../guard/index.js");
      // Exit at once: a stdin that never closes must not keep the hook waiting.
      process.exit(await guardMain());
    } catch {
      // Fails open: a broken Guard never blocks work (ARCHITECTURE: Himaya Guard).
      process.stderr.write(
        "Himaya Guard had a problem and let this through without checking it.\n",
      );
      return 1;
    }
  }
  const { main, reportCrash } = await import("./main.js");
  try {
    return await main(argv);
  } catch (e) {
    reportCrash(e);
    return 2;
  }
}

void run().then((code) => {
  process.exitCode = code;
});
