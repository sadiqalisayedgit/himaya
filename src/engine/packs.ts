/** Check packs (ARCHITECTURE: Check packs). v0.1 packs are built in only. */
import type { ScanContext } from "./context.js";
import type { Discovered } from "./discover.js";
import type { Finding } from "./finding.js";

export type Check = {
  id: string;
  run(ctx: ScanContext): Promise<Finding[]> | Finding[];
};

export type Pack = {
  id: string;
  version: string;
  label: string;
  appliesTo(d: Discovered): boolean;
  /** Plain-English reason shown when the pack is skipped. */
  skipReason: string;
  checks: Check[];
  tracks: string[];
};

export type PackRun = {
  id: string;
  label: string;
  ran: boolean;
  reason?: string;
  checks: string[];
};
