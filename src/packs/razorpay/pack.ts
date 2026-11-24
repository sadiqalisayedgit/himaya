import type { Pack } from "../../engine/packs.js";

export const razorpayPack: Pack = {
  id: "razorpay",
  version: "0.1.0",
  label: "Razorpay",
  appliesTo: (d) => d.razorpay,
  skipReason: "Razorpay checks skipped: no Razorpay found.",
  checks: [],
  tracks: ["TT-02"],
};
