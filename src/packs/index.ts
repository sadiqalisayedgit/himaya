import type { Pack } from "../engine/packs.js";
import { corePack } from "./core/pack.js";
import { nextjsPack } from "./nextjs/pack.js";
import { vitePack } from "./vite/pack.js";
import { supabasePack } from "./supabase/pack.js";
import { razorpayPack } from "./razorpay/pack.js";
import { stripePack } from "./stripe/pack.js";

/** Built-in packs, in the order they run. v0.1 never loads third-party packs (TT-04). */
export const PACKS: readonly Pack[] = [
  corePack,
  nextjsPack,
  vitePack,
  supabasePack,
  razorpayPack,
  stripePack,
];
