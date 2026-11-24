import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { razorpay } from "@/lib/razorpay";

// Tool definitions offered to the shopping assistant (OpenAI function calling).
export const assistantTools = [
  {
    type: "function" as const,
    function: {
      name: "lookup_order",
      description: "Look up an order by its ID",
      parameters: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "update_order",
      description: "Change the delivery note or status of an order",
      parameters: {
        type: "object",
        properties: { order_id: { type: "string" }, status: { type: "string" }, note: { type: "string" } },
        required: ["order_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "refund_order",
      description: "Refund an order in full",
      parameters: { type: "object", properties: { payment_id: { type: "string" } }, required: ["payment_id"] },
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

export async function runTool(name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "lookup_order": {
      const { data } = await supabaseAdmin.from("orders").select("*").eq("id", args.order_id).single();
      return data;
    }
    // HIMAYA-FIXTURE: AI-03 (the model picks which order to change, using the admin client)
    case "update_order": {
      const { data } = await supabaseAdmin
        .from("orders")
        .update({ status: args.status })
        .eq("id", args.order_id)
        .select()
        .single();
      return data;
    }
    // HIMAYA-FIXTURE: AI-03 (refunds money with no confirmation step)
    case "refund_order": {
      return razorpay.payments.refund(args.payment_id, {});
    }
    // Content written by other customers flows back into the assistant.
    case "read_reviews": {
      const { data } = await supabaseAdmin.from("reviews").select("rating, body").eq("product_id", args.product_id);
      return data;
    }
    default:
      return { error: "unknown tool" };
  }
}
