import "server-only";
import { createClient } from "@supabase/supabase-js";

// Server only: the service-role client, for webhooks that act without a signed-in user.
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
);
