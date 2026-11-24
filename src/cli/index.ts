#!/usr/bin/env node
/** Himaya command-line entry point. Commands are added milestone by milestone (docs/ROADMAP.md). */

export const VERSION = "0.0.0";

function main(argv: readonly string[]): number {
  const [command] = argv;
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  process.stdout.write("Himaya: a security chief for vibe-coded apps.\nUsage: himaya <command>\n");
  return command === undefined || command === "--help" || command === "help" ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
