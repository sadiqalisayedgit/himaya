import type { Pack } from "../../engine/packs.js";
import { sec02 } from "./checks/sec02.js";
import { hard08 } from "./checks/hard08.js";
import { hard09 } from "./checks/hard09.js";

/** Stack-independent checks: SEC-02, HARD-08, HARD-09, AI, AGENT and DEPS. Always runs. */
export const corePack: Pack = {
  id: "core",
  version: "0.1.0",
  label: "Core",
  appliesTo: () => true,
  skipReason: "",
  checks: [sec02, hard08, hard09],
  tracks: ["TT-01", "TT-02", "TT-03", "TT-04", "TT-05", "TT-06"],
};
