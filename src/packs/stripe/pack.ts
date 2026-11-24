import type { Pack } from "../../engine/packs.js";

export const stripePack: Pack = {
  id: "stripe",
  version: "0.1.0",
  label: "Stripe",
  appliesTo: (d) => d.stripe,
  skipReason: "Stripe checks skipped: no Stripe found.",
  checks: [],
  tracks: ["TT-02"],
};
