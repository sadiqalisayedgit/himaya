import type { Pack } from "../../engine/packs.js";
import { sec01 } from "../nextjs/checks/sec01.js";
import { access01, access02, access03, access04, access05 } from "../nextjs/checks/access.js";
import { inj01 } from "../nextjs/checks/inj01.js";
import { HARD_NEXTJS } from "../nextjs/checks/hard.js";

/**
 * React (Vite) apps with Supabase Edge Functions, Lovable's default output (docs/CHECKS.md). The
 * same checks as the Next.js pack, reading browser code from `src/` and server code from
 * `supabase/functions/` (Deno handlers), with `VITE_` as the browser prefix.
 */
export const vitePack: Pack = {
  id: "vite",
  version: "0.1.0",
  label: "React (Vite) with Supabase Edge Functions",
  appliesTo: (d) => d.vite.present,
  skipReason: "Vite checks skipped: no Vite app found (or it's a Next.js app).",
  checks: [sec01, access01, access02, access03, access04, access05, inj01, ...HARD_NEXTJS],
  tracks: ["TT-02", "TT-03", "TT-06"],
};
