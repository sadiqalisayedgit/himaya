import { createClient } from "@supabase/supabase-js";

// Look-alike (must not be flagged): the anon key is meant for the browser; row security protects data.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);
