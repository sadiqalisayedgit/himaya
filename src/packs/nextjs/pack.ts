import type { Pack } from "../../engine/packs.js";
import { sec01 } from "./checks/sec01.js";
import { access01, access02, access03, access04, access05 } from "./checks/access.js";
import { inj01 } from "./checks/inj01.js";
import { HARD_NEXTJS } from "./checks/hard.js";

export const nextjsPack: Pack = {
  id: "nextjs",
  version: "0.1.0",
  label: "Next.js",
  appliesTo: (d) => d.nextjs.present,
  skipReason: "Next.js checks skipped: no Next.js found.",
  checks: [sec01, access01, access02, access03, access04, access05, inj01, ...HARD_NEXTJS],
  tracks: ["TT-02", "TT-03", "TT-06"],
};
