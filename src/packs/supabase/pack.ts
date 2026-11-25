import type { Pack } from "../../engine/packs.js";
import { sec03 } from "./checks/sec03.js";
import { DATA_CHECKS } from "./checks/data.js";

export const supabasePack: Pack = {
  id: "supabase",
  version: "0.1.0",
  label: "Supabase",
  appliesTo: (d) => d.supabase.present,
  skipReason: "Supabase checks skipped: no Supabase found.",
  checks: [sec03, ...DATA_CHECKS],
  tracks: ["TT-02", "TT-07"],
};
