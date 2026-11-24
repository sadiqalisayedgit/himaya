import "server-only";
import { createClient } from "@/lib/supabase/server";
import { securityEvent } from "@/lib/security-event";

// Checks the admin flag on the server, from the profiles table (users can't change it).
export async function requireAdmin() {
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    securityEvent("permission.denied", { reason: "not-signed-in" });
    throw new Error("Not allowed");
  }
  const { data: profile } = await supabase.from("profiles").select("is_admin").eq("id", data.user.id).single();
  if (!profile?.is_admin) {
    securityEvent("permission.denied", { reason: "not-admin", userId: data.user.id });
    throw new Error("Not allowed");
  }
  return { supabase, user: data.user };
}
