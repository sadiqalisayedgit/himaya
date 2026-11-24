import "server-only";
import { createClient } from "@/lib/supabase/server";
import { securityEvent } from "@/lib/security-event";

export async function requireUser() {
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    securityEvent("permission.denied", { reason: "not-signed-in" });
    return null;
  }
  return { supabase, user: data.user };
}
