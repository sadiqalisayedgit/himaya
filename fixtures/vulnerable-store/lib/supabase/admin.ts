import { createClient } from "@supabase/supabase-js";

// HIMAYA-FIXTURE: SEC-03 (service-role client without "server-only", imported by a client component)
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);
