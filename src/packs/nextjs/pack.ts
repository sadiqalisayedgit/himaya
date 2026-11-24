import type { Pack } from "../../engine/packs.js";

export const nextjsPack: Pack = {
  id: "nextjs",
  version: "0.1.0",
  label: "Next.js",
  appliesTo: (d) => d.nextjs.present,
  skipReason: "Next.js checks skipped: no Next.js found.",
  checks: [],
  tracks: ["TT-02", "TT-03", "TT-06"],
};
