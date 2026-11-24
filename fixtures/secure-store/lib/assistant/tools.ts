import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Action-Selector design: the assistant picks from a fixed list of actions. Every action is bound
// to the signed-in user (from the session, never from the model), and risky actions only create a
// proposal that the customer confirms with a click.
export const assistantTools = [
  {
    type: "function" as const,
    function: {
      name: "lookup_order",
      description: "Look up one of the customer's own orders",
      parameters: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_update_order",
      description: "Propose a change to one of the customer's own orders; the customer must confirm it",
      parameters: {
        type: "object",
        properties: { order_id: { type: "string" }, note: { type: "string" } },
        required: ["order_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_refund",
      description: "Propose a refund for one of the customer's own orders; the customer must confirm it",
      parameters: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "read_reviews",
      description: "Read what other customers wrote about a product",
      parameters: { type: "object", properties: { product_id: { type: "string" } }, required: ["product_id"] },
    },
  },
];

type Args = Record<string, string>;

export async function runTool(supabase: SupabaseClient, userId: string, name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "lookup_order": {
      const { data } = await supabase
        .from("orders")
        .select("id, status, total_paise")
        .eq("id", args.order_id)
        .eq("user_id", userId)
        .single();
      return data;
    }
    case "propose_update_order":
    case "propose_refund": {
      const { data: order } = await supabase.from("orders").select("id").eq("id", args.order_id).eq("user_id", userId).single();
      if (!order) return { error: "not found" };
      const { data } = await supabase
        .from("assistant_proposals")
        .insert({ user_id: userId, order_id: order.id, action: name === "propose_refund" ? "refund" : "update", note: args.note ?? null })
        .select("id")
        .single();
      return { proposal: data?.id, needsConfirmation: true };
    }
    case "read_reviews": {
      const { data } = await supabase.from("reviews").select("rating, body").eq("product_id", args.product_id);
      return data;
    }
    default:
      return { error: "unknown tool" };
  }
}
