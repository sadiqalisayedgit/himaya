import { createBrowserClient } from "@supabase/ssr";

// Look-alike (must not be flagged): the anon key is meant to be public.
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
