import type { Pack } from "../../engine/packs.js";
import { PAY_CHECKS } from "../payments/checks.js";

export const razorpayPack: Pack = {
  id: "razorpay",
  version: "0.1.0",
  label: "Razorpay",
  appliesTo: (d) => d.razorpay,
  skipReason: "Razorpay checks skipped: no Razorpay found.",
  checks: PAY_CHECKS,
  tracks: ["TT-02"],
};
