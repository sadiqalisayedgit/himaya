import type { Pack } from "../../engine/packs.js";
import { PAY_CHECKS } from "../payments/checks.js";

/** The payment checks serve both providers; the scan runs a check shared by two packs only once. */
export const stripePack: Pack = {
  id: "stripe",
  version: "0.1.0",
  label: "Stripe",
  appliesTo: (d) => d.stripe,
  skipReason: "Stripe checks skipped: no Stripe found.",
  checks: PAY_CHECKS,
  tracks: ["TT-02"],
};
