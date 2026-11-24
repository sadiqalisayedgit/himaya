import type { Pack } from "../../engine/packs.js";

/** Stack-independent checks: SEC-02, HARD-08, HARD-09, AI, AGENT and DEPS. Always runs. */
export const corePack: Pack = {
  id: "core",
  version: "0.1.0",
  label: "Core",
  appliesTo: () => true,
  skipReason: "",
  checks: [],
  tracks: ["TT-01", "TT-02", "TT-03", "TT-04", "TT-05", "TT-06"],
};
