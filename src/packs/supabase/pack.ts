import type { Pack } from "../../engine/packs.js";

export const supabasePack: Pack = {
  id: "supabase",
  version: "0.1.0",
  label: "Supabase",
  appliesTo: (d) => d.supabase.present,
  skipReason: "Supabase checks skipped: no Supabase found.",
  checks: [],
  tracks: ["TT-02", "TT-07"],
};
