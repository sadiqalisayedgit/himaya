import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";

const DAILY_LIMIT = 200;

// Counts each AI call against the user's daily budget; refuses once the budget is used.
export async function useDailyBudget(userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.rpc("use_ai_budget", { p_user_id: userId, p_limit: DAILY_LIMIT });
  return data === true;
}
