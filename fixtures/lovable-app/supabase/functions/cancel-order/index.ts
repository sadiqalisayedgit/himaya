import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { z } from "npm:zod@3.23.8";
import { corsHeaders } from "../_shared/cors.ts";

const Body = z.object({ orderId: z.string().uuid() });

// Look-alike (must not be flagged): checks the caller's token, then changes only their own order.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } },
  );
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    console.warn("security:permission.denied", { fn: "cancel-order" });
    return new Response("Please sign in", { status: 401 });
  }
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return new Response("Bad request", { status: 400 });
  const { error } = await supabase
    .from("orders")
    .update({ status: "cancelled" })
    .eq("id", parsed.data.orderId)
    .eq("buyer_id", user.id);
  if (error) return new Response("Could not cancel the order", { status: 500 });
  return new Response(JSON.stringify({ ok: true }), {
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
});
