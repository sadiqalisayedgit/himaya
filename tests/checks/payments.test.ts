/**
 * M6: PAY-01 to PAY-05, the `server-price` promise (fed by PAY-01) and Guard's PAY-02 red line.
 * Each check: detects (the planted fixture case), does not detect (secure-store and look-alikes),
 * and the guard rules from CHECKS.md ("Not a finding when"). The per-check "fixed" case arrives
 * with fixes in M9; secure-store stands in until then (DECISIONS).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";
import { tempFixture } from "../helpers/fixture.js";
import { unsignedPaymentWebhook } from "../../src/guard/redlines.js";

const PAY = ["PAY-01", "PAY-02", "PAY-03", "PAY-04", "PAY-05"];
const PKG = JSON.stringify({
  dependencies: {
    next: "14.2.25",
    "@supabase/supabase-js": "2.45.0",
    razorpay: "2.9.4",
    stripe: "16.0.0",
  },
});

async function fixture(name: string): Promise<Finding[]> {
  const fx = tempFixture(name, { git: false });
  try {
    return (await scan(fx.dir, { online: false, checks: PAY })).findings;
  } finally {
    fx.cleanup();
  }
}

async function project(
  files: Record<string, string>,
  checks = PAY,
  promises = false,
): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-m6-"));
  try {
    for (const [p, t] of Object.entries({ "package.json": PKG, ...files })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    return await scan(d, { online: false, checks, promises });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
const found = (r: ScanResult) =>
  r.findings
    .map((f) => [f.checkId, f.location.file])
    .sort((a, b) => a.join().localeCompare(b.join()));
const profile = (yaml: string) => `# App\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n`;
const ADMIN = `import { createClient } from "@supabase/supabase-js";\nexport const supabaseAdmin = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");\n`;
const RZP = `import Razorpay from "razorpay";\nexport const razorpay = new Razorpay({ key_id: "k", key_secret: process.env.RAZORPAY_KEY_SECRET ?? "" });\n`;

describe("M6 detects the planted cases and stays quiet elsewhere", () => {
  it("vulnerable-store: PAY-01 to PAY-05 at the planted places, in the plain sentences", async () => {
    const f = await fixture("vulnerable-store");
    expect(f.map((x) => [x.checkId, x.location.file, x.severity]).sort()).toEqual([
      ["PAY-01", "app/api/checkout/route.ts", "critical"],
      ["PAY-02", "app/api/stripe/webhook/route.ts", "critical"],
      ["PAY-03", "app/api/razorpay/webhook/route.ts", "high"],
      ["PAY-04", "app/api/razorpay/webhook/route.ts", "medium"],
      ["PAY-05", "app/api/razorpay/webhook/route.ts", "medium"],
    ]);
    expect(f.find((x) => x.checkId === "PAY-05")?.title).toBe(
      "A customer can get a full refund and keep the loyalty points.",
    );
  }, 180_000);

  it("finds nothing in secure-store, social-app or shield-store", async () => {
    for (const name of ["secure-store", "social-app", "shield-store"])
      expect(await fixture(name), name).toEqual([]);
  }, 300_000);
});

describe("guard rules (Not a finding when)", () => {
  it("PAY-01: a price the server computes is fine; an amount from the request or a server action's argument isn't", async () => {
    const r = await project({
      "lib/razorpay.ts": RZP,
      "lib/price.ts": `const PRICES: Record<string, number> = { mug: 49900 };\nexport function priceCart(items: { id: string; qty: number }[]) {\n  return items.reduce((s, i) => s + (PRICES[i.id] ?? 0) * i.qty, 0);\n}\n`,
      "app/api/ok/route.ts": `import { razorpay } from "@/lib/razorpay";\nimport { priceCart } from "@/lib/price";\nexport async function POST(req: Request) {\n  const { items } = await req.json();\n  const order = await razorpay.orders.create({ amount: priceCart(items), currency: "INR" });\n  return Response.json(order);\n}\n`,
      "app/api/bad/route.ts": `import { razorpay } from "@/lib/razorpay";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  const order = await razorpay.orders.create({ amount: Number(body.amount), currency: "INR" });\n  return Response.json(order);\n}\n`,
      "app/pay/actions.ts": `"use server";\nimport { razorpay } from "@/lib/razorpay";\nexport async function pay(amount: number) {\n  return razorpay.orders.create({ amount, currency: "INR" });\n}\n`,
    });
    expect(found(r)).toEqual([
      ["PAY-01", "app/api/bad/route.ts"],
      ["PAY-01", "app/pay/actions.ts"],
    ]);
  }, 180_000);

  it("PAY-02: a verify helper counts through the import, not by its name", async () => {
    const hook = (from: string) =>
      `import { supabaseAdmin } from "@/lib/admin";\nimport { verifySig } from "${from}";\nexport async function POST(req: Request) {\n  const raw = await req.text();\n  if (!verifySig(raw, req.headers.get("x-razorpay-signature") ?? "")) return new Response(null, { status: 400 });\n  const event = JSON.parse(raw);\n  if (event.event === "payment.captured") {\n    const p = event.payload.payment.entity;\n    const { data: order } = await supabaseAdmin.from("orders").select("id, total_paise, currency").eq("razorpay_order_id", p.order_id).eq("status", "pending").single();\n    if (!order || p.amount !== order.total_paise || p.currency !== order.currency) return new Response(null, { status: 200 });\n    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("id", order.id).eq("status", "pending");\n  }\n  return Response.json({ ok: true });\n}\n`;
    const r = await project({
      "lib/admin.ts": ADMIN,
      "lib/verify.ts": `import { createHmac, timingSafeEqual } from "node:crypto";\nexport function verifySig(raw: string, sig: string) {\n  const want = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET ?? "").update(raw).digest();\n  const got = Buffer.from(sig, "hex");\n  return got.length === want.length && timingSafeEqual(got, want);\n}\n`,
      "lib/fake.ts": `export function verifySig(_raw: string, sig: string) {\n  return sig.length > 0;\n}\n`,
      "app/api/razorpay/webhook/route.ts": hook("@/lib/verify"),
      "app/api/razorpay/legacy/route.ts": hook("@/lib/fake"),
    });
    expect(found(r)).toEqual([["PAY-02", "app/api/razorpay/legacy/route.ts"]]);
  }, 180_000);

  it("PAY-05: a refund handler that takes the reward back is fine; a cash-like reward with none is high", async () => {
    const webhook = (refund: string) =>
      `import { supabaseAdmin } from "@/lib/admin";\nimport { validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n  const raw = await req.text();\n  if (!validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s")) return new Response(null, { status: 400 });\n  const event = JSON.parse(raw);\n  const { error } = await supabaseAdmin.from("processed_events").insert({ id: event.id });\n  if (error) return Response.json({ duplicate: true });\n  if (event.event === "payment.captured") {\n    const p = event.payload.payment.entity;\n    const { data: o } = await supabaseAdmin.from("orders").select("id, user_id, total_paise, currency").eq("razorpay_order_id", p.order_id).single();\n    if (!o || p.amount !== o.total_paise || p.currency !== o.currency) return Response.json({});\n    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("id", o.id);\n    await supabaseAdmin.rpc("add_wallet_credit", { uid: o.user_id, order_id: o.id });\n  }\n${refund}  return Response.json({ ok: true });\n}\n`;
    const reversed = await project({
      "lib/admin.ts": ADMIN,
      "app/api/razorpay/webhook/route.ts": webhook(
        `  if (event.event === "refund.processed") {\n    await supabaseAdmin.rpc("reverse_wallet_credit", { order_id: event.payload.refund.entity.notes.order_id });\n  }\n`,
      ),
    });
    expect(found(reversed)).toEqual([]);
    const kept = await project({
      "lib/admin.ts": ADMIN,
      "app/api/razorpay/webhook/route.ts": webhook(""),
    });
    expect(kept.findings.map((f) => [f.checkId, f.severity, f.title])).toEqual([
      ["PAY-05", "high", "A customer can get a full refund and keep the wallet credit."],
    ]);
  }, 240_000);
});

describe("server-price promises (fed by PAY-01)", () => {
  it("the shop's fair-price promise is broken in vulnerable-store and kept in secure-store", async () => {
    const status = async (name: string) => {
      const fx = tempFixture(name, { git: false });
      try {
        const r = await scan(fx.dir, { online: false, checks: ["PAY-01"], promises: true });
        return r.promises.filter((p) => p.id === "fair-price").map((p) => p.status);
      } finally {
        fx.cleanup();
      }
    };
    expect(await status("vulnerable-store")).toEqual(["broken"]);
    expect(await status("secure-store")).toEqual(["kept"]);
  }, 300_000);

  const promise = (routes: string) =>
    profile(
      `promises:\n  - id: fair-price\n    says: "Buyers always pay the price we set."\n    kind: server-price\n    routes: [${routes}]`,
    );
  it("kept when the listed route computes the price on the server, broken when it takes it from the request", async () => {
    const files = {
      "lib/razorpay.ts": RZP,
      "lib/price.ts": `const PRICES: Record<string, number> = { mug: 49900 };\nexport function priceCart(items: string[]) {\n  return items.reduce((s, id) => s + (PRICES[id] ?? 0), 0);\n}\n`,
      "app/api/checkout/route.ts": `import { razorpay } from "@/lib/razorpay";\nimport { priceCart } from "@/lib/price";\nexport async function POST(req: Request) {\n  const { items } = await req.json();\n  return Response.json(await razorpay.orders.create({ amount: priceCart(items), currency: "INR" }));\n}\n`,
      "app/api/tip/route.ts": `import { razorpay } from "@/lib/razorpay";\nexport async function POST(req: Request) {\n  const { amount } = await req.json();\n  return Response.json(await razorpay.orders.create({ amount, currency: "INR" }));\n}\n`,
    };
    const status = async (routes: string) =>
      (await project({ ...files, "himaya.md": promise(routes) }, ["SEC-01"], true)).promises.map(
        (p) => [p.status, p.firstFailure],
      );
    expect(await status("/api/checkout")).toEqual([["kept", undefined]]);
    expect(await status("/api/checkout, /api/tip")).toEqual([
      ["broken", "a buyer could change the amount /api/tip charges (app/api/tip/route.ts:4)"],
    ]);
  }, 240_000);
});

describe("Guard's PAY-02 red line (text only)", () => {
  const unsigned = `export async function POST(req: Request) {\n  const event = await req.json();\n  if (event.type === "checkout.session.completed") await markPaid(event);\n  return Response.json({});\n}\n`;
  it("flags a payment webhook route with no signature check, and nothing else", () => {
    expect(unsignedPaymentWebhook("app/api/stripe/events/route.ts", unsigned)).toBe(true);
    expect(unsignedPaymentWebhook("pages/api/pay-hook.ts", unsigned)).toBe(true);
    expect(unsignedPaymentWebhook("supabase/functions/stripe-webhook/index.ts", unsigned)).toBe(
      true,
    );
    // Signed with the SDK, an HMAC compared in constant time, or a verify helper.
    for (const check of [
      "stripe.webhooks.constructEvent(raw, sig, secret);",
      `createHmac("sha256", s).update(raw).digest(); timingSafeEqual(a, b);`,
      "if (!verifyRazorpaySignature(raw, sig)) return;",
    ])
      expect(
        unsignedPaymentWebhook("app/api/stripe/events/route.ts", `${check}\n${unsigned}`),
        check,
      ).toBe(false);
    // Not a server route, or not about payments.
    expect(unsignedPaymentWebhook("lib/stripe-events.ts", unsigned)).toBe(false);
    expect(
      unsignedPaymentWebhook(
        "app/api/github/webhook/route.ts",
        `export async function POST() { return Response.json({}); }\n`,
      ),
    ).toBe(false);
  });
});

describe("cases from the M6 independent review", () => {
  const route = (body: string, imports = "") =>
    `${imports}import { razorpay } from "@/lib/razorpay";\nexport async function POST(req: Request) {\n  const body = await req.json();\n${body}}\n`;

  it("PAY-01: amounts summed, clamped or converted from the request, and a helper that sends its argument, are found", async () => {
    const r = await project({
      "lib/razorpay.ts": RZP,
      "lib/money.ts": `export function toPaise(rupees: number) {\n  return Math.round(rupees * 100);\n}\n`,
      "lib/pay.ts": `import { razorpay } from "@/lib/razorpay";\nexport async function createOrder(amount: number) {\n  return razorpay.orders.create({ amount, currency: "INR" });\n}\n`,
      "app/api/a/route.ts": route(
        `  const amount = body.items.reduce((s: number, i: { price: number; qty: number }) => s + i.price * i.qty, 0);\n  return Response.json(await razorpay.orders.create({ amount, currency: "INR" }));\n`,
      ),
      "app/api/b/route.ts": route(
        `  return Response.json(await razorpay.orders.create({ amount: Math.max(1, body.amount), currency: "INR" }));\n`,
      ),
      "app/api/c/route.ts": route(
        `  return Response.json(await razorpay.orders.create({ amount: toPaise(body.amount), currency: "INR" }));\n`,
        `import { toPaise } from "@/lib/money";\n`,
      ),
      "app/api/d/route.ts": `import { createOrder } from "@/lib/pay";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  return Response.json(await createOrder(body.amount));\n}\n`,
    });
    expect(found(r)).toEqual([
      ["PAY-01", "app/api/a/route.ts"],
      ["PAY-01", "app/api/b/route.ts"],
      ["PAY-01", "app/api/c/route.ts"],
      ["PAY-01", "app/api/d/route.ts"],
    ]);
  }, 180_000);

  it("PAY-01: a parsed cart priced on the server, a Stripe Price ID, metadata, and an amount refused on mismatch are fine", async () => {
    const r = await project({
      "lib/razorpay.ts": RZP,
      "lib/stripe.ts": `import Stripe from "stripe";\nexport const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "");\n`,
      "lib/price.ts": `const PRICES: Record<string, number> = { mug: 49900 };\nexport function priceCart(items: string[]) {\n  return items.reduce((s, id) => s + (PRICES[id] ?? 0), 0);\n}\n`,
      "app/api/a/route.ts": route(
        `  return Response.json(await razorpay.orders.create({ amount: priceCart(Cart.parse(body).items), currency: "INR", notes: { total: body.total } }));\n`,
        `import { priceCart } from "@/lib/price";\nimport { Cart } from "@/lib/cart";\n`,
      ),
      "lib/cart.ts": `import { z } from "zod";\nexport const Cart = z.object({ items: z.array(z.string()) });\n`,
      "app/api/b/route.ts": `import { stripe } from "@/lib/stripe";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  const s = await stripe.checkout.sessions.create({ mode: "payment", line_items: [{ price: body.priceId, quantity: 1 }], metadata: { total: body.total } });\n  return Response.json({ url: s.url });\n}\n`,
      "app/api/c/route.ts": route(
        `  const total = priceCart(body.items);\n  if (body.amount !== total) return new Response(null, { status: 400 });\n  return Response.json(await razorpay.orders.create({ amount: body.amount, currency: "INR" }));\n`,
        `import { priceCart } from "@/lib/price";\n`,
      ),
    });
    expect(found(r)).toEqual([]);
  }, 180_000);

  const hookBody = `  const event = JSON.parse(raw);\n  if (event.event === "payment.captured") {\n    const p = event.payload.payment.entity;\n    const { data: order } = await supabaseAdmin.from("orders").update({ status: "paid" }).eq("razorpay_order_id", p.order_id).eq("status", "pending").select("id").single();\n    if (!order) return Response.json({});\n  }\n  return Response.json({ ok: true });\n`;
  const hook = (verify: string) =>
    `import { supabaseAdmin } from "@/lib/admin";\nimport { validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n  const raw = await req.text();\n${verify}${hookBody}}\n`;

  it("PAY-02: a check in a comment, a result that's ignored, or one after the first change doesn't count; other webhooks and GET pings are not PAY-02's", async () => {
    const r = await project({
      "lib/admin.ts": ADMIN,
      "app/api/razorpay/a/route.ts": hook(`  // TODO validateWebhookSignature(raw, sig, secret)\n`),
      "app/api/razorpay/b/route.ts": hook(
        `  validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s");\n`,
      ),
      "app/api/razorpay/c/route.ts": `import { supabaseAdmin } from "@/lib/admin";\nimport { validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n  const raw = await req.text();\n  await supabaseAdmin.from("webhook_log").insert({ raw });\n  if (!validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s")) return new Response(null, { status: 400 });\n${hookBody}}\n`,
      "app/api/razorpay/ok/route.ts": hook(
        `  if (!validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s")) return new Response(null, { status: 400 });\n`,
      ),
      "app/api/clerk/webhook/route.ts": `import { Webhook } from "svix";\nimport { supabaseAdmin } from "@/lib/admin";\nexport async function POST(req: Request) {\n  const evt = new Webhook("s").verify(await req.text(), {}) as { data: { id: string } };\n  await supabaseAdmin.from("profiles").insert({ id: evt.data.id });\n  return Response.json({});\n}\n`,
      "app/api/stripe/webhook/route.ts": `import Stripe from "stripe";\nexport async function GET() {\n  return Response.json({ ok: true, provider: "stripe" });\n}\n`,
    });
    expect(found(r).filter(([id]) => id === "PAY-02")).toEqual([
      ["PAY-02", "app/api/razorpay/a/route.ts"],
      ["PAY-02", "app/api/razorpay/b/route.ts"],
      ["PAY-02", "app/api/razorpay/c/route.ts"],
    ]);
    const parsed = await project({
      "lib/admin.ts": ADMIN,
      "app/api/stripe/webhook/route.ts": `import Stripe from "stripe";\nimport { supabaseAdmin } from "@/lib/admin";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  const event = new Stripe("k").webhooks.constructEvent(JSON.stringify(body), req.headers.get("stripe-signature") ?? "", "s");\n  if (event.type === "checkout.session.completed") await supabaseAdmin.from("orders").update({ status: "paid" }).eq("stripe_session_id", event.id).eq("status", "pending");\n  return Response.json({});\n}\n`,
    });
    expect(parsed.findings.map((f) => [f.checkId, f.confidence])).toEqual([["PAY-02", "likely"]]);
  }, 180_000);

  it("PAY-03: only payment records count, comparisons must be with the stored order, and browser code that marks orders paid is found", async () => {
    const webhook = (check: string) =>
      `import { supabaseAdmin } from "@/lib/admin";\nimport { validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n  const raw = await req.text();\n  if (!validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s")) return new Response(null, { status: 400 });\n  const { error } = await supabaseAdmin.from("processed_events").insert({ id: JSON.parse(raw).id });\n  if (error) return Response.json({});\n  const p = JSON.parse(raw).payload.payment.entity;\n  if (JSON.parse(raw).event === "payment.captured") {\n    const { data: order } = await supabaseAdmin.from("orders").select("id, total_paise, currency").eq("razorpay_order_id", p.order_id).single();\n${check}    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("razorpay_order_id", p.order_id);\n  }\n  return Response.json({});\n}\n`;
    const r = await project({
      "lib/admin.ts": ADMIN,
      "app/tasks/actions.ts": `"use server";\nimport { supabaseAdmin } from "@/lib/admin";\nexport async function done(id: string) {\n  await supabaseAdmin.from("tasks").update({ status: "completed" }).eq("id", id);\n}\n`,
      "app/api/razorpay/a/route.ts": webhook(
        `    if (p.currency !== "INR" || p.amount === 0) return Response.json({});\n`,
      ),
      "app/api/razorpay/b/route.ts": webhook(
        `    if (!order || p.amount !== order.total_paise) return Response.json({});\n`,
      ),
      "app/api/razorpay/ok/route.ts": webhook(
        `    if (!order || p.amount !== order.total_paise || p.currency !== order.currency) return Response.json({});\n`,
      ),
      "components/pay-button.tsx": `"use client";\nimport { createClient } from "@supabase/supabase-js";\nconst supabase = createClient("u", "anon");\nexport function PayButton({ id }: { id: string }) {\n  const pay = () => new (window as unknown as { Razorpay: new (o: object) => { open(): void } }).Razorpay({ handler: async () => { await supabase.from("orders").update({ status: "paid" }).eq("id", id); } }).open();\n  return <button onClick={pay}>Pay</button>;\n}\n`,
    });
    expect(
      r.findings
        .filter((f) => f.checkId === "PAY-03")
        .map((f) => [f.location.file, f.explanation.split(",")[0]])
        .sort(),
    ).toEqual([
      [
        "app/api/razorpay/a/route.ts",
        "app/api/razorpay/a/route.ts marks the order paid without comparing the amount and currency to the stored order",
      ],
      [
        "app/api/razorpay/b/route.ts",
        "app/api/razorpay/b/route.ts marks the order paid without comparing the currency to the stored order",
      ],
      [
        "components/pay-button.tsx",
        "components/pay-button.tsx runs in the browser and marks the order paid",
      ],
    ]);
  }, 180_000);

  it("PAY-04: recording into a unique table first is fine; a late log insert or an unchecked status update isn't", async () => {
    const sig = `  if (!validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s")) return new Response(null, { status: 400 });\n  const event = JSON.parse(raw);\n`;
    const head = `import { supabaseAdmin } from "@/lib/admin";\nimport { validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n  const raw = await req.text();\n${sig}  if (event.event !== "payment.captured") return Response.json({});\n`;
    const r = await project({
      "lib/admin.ts": ADMIN,
      "supabase/migrations/1_init.sql": `create table public.payment_log (id bigserial primary key, razorpay_payment_id text unique);\n`,
      "app/api/razorpay/ok/route.ts": `${head}  const { error } = await supabaseAdmin.from("payment_log").insert({ razorpay_payment_id: event.payload.payment.entity.id });\n  if (error) return Response.json({});\n  await supabaseAdmin.rpc("add_loyalty_points", { order_id: event.payload.payment.entity.order_id, pending: true });\n  return Response.json({});\n}\n`,
      "app/api/razorpay/late/route.ts": `${head}  await supabaseAdmin.rpc("mark_paid", { order_id: event.payload.payment.entity.order_id });\n  await supabaseAdmin.from("audit_events").insert({ id: event.id });\n  return Response.json({});\n}\n`,
      "app/api/razorpay/status/route.ts": `${head}  await supabaseAdmin.from("orders").update({ status: "paid" }).eq("razorpay_order_id", event.payload.payment.entity.order_id).eq("status", "pending");\n  await supabaseAdmin.rpc("send_receipt", { order_id: event.payload.payment.entity.order_id });\n  return Response.json({});\n}\n`,
    });
    expect(found(r).filter(([id]) => id === "PAY-04")).toEqual([
      ["PAY-04", "app/api/razorpay/late/route.ts"],
      ["PAY-04", "app/api/razorpay/status/route.ts"],
    ]);
  }, 180_000);

  it("PAY-05: pending grants and dispute reversals are fine, a paid invoice's balance isn't a reward, and a verify route's grant counts", async () => {
    const sig = `  const raw = await req.text();\n  if (!validateWebhookSignature(raw, req.headers.get("x-razorpay-signature") ?? "", "s")) return new Response(null, { status: 400 });\n  const event = JSON.parse(raw);\n  const { error } = await supabaseAdmin.from("processed_events").insert({ id: event.id });\n  if (error) return Response.json({});\n`;
    const head = `import { supabaseAdmin } from "@/lib/admin";\nimport { validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n${sig}`;
    const fine = await project({
      "lib/admin.ts": ADMIN,
      "app/api/razorpay/webhook/route.ts": `${head}  if (event.event === "payment.captured") {\n    await supabaseAdmin.from("invoices").update({ status: "paid", balance: 0 }).eq("id", event.id).eq("status", "open");\n    await supabaseAdmin.from("referral_rewards").insert({ order_id: event.id, status: "pending" });\n    await supabaseAdmin.rpc("add_cashback", { order_id: event.id });\n  }\n  if (event.event === "charge.dispute.created") {\n    await supabaseAdmin.rpc("reverse_cashback", { order_id: event.id });\n  }\n  return Response.json({});\n}\n`,
    });
    expect(found(fine).filter(([id]) => id === "PAY-05")).toEqual([]);
    const verifyRoute = await project({
      "lib/admin.ts": ADMIN,
      "app/api/payment/verify/route.ts": `import { supabaseAdmin } from "@/lib/admin";\nimport { validatePaymentVerification } from "razorpay/dist/utils/razorpay-utils";\nexport async function POST(req: Request) {\n  const b = await req.json();\n  if (!validatePaymentVerification({ order_id: b.order_id, payment_id: b.payment_id }, b.signature, "s")) return new Response(null, { status: 400 });\n  await supabaseAdmin.rpc("add_store_credit", { order_id: b.order_id });\n  return Response.json({});\n}\n`,
    });
    expect(
      verifyRoute.findings.filter((f) => f.checkId === "PAY-05").map((f) => [f.severity, f.title]),
    ).toEqual([["high", "A customer can get a full refund and keep the store credit."]]);
  }, 240_000);
});

describe("Guard's PAY-02 red line can be switched off by the owner", () => {
  it("blocks a new unsigned webhook, and lets it through with a guard_ignore and a reason", async () => {
    const { guardCheck } = await import("../../src/guard/index.js");
    const d = mkdtempSync(join(tmpdir(), "himaya-m6-guard-"));
    try {
      writeFileSync(join(d, "package.json"), PKG);
      const call = JSON.stringify({
        session_id: "t",
        hook_event_name: "PreToolUse",
        cwd: d,
        tool_name: "Write",
        tool_input: {
          file_path: join(d, "app/api/stripe/hook/route.ts"),
          content: `export async function POST(req: Request) {\n  const event = await req.json();\n  if (event.type === "checkout.session.completed") await fulfil(event);\n  return Response.json({});\n}\n`,
        },
      });
      expect(guardCheck(call)).toMatchObject({ code: 2, rule: "PAY-02" });
      writeFileSync(
        join(d, "himaya.md"),
        profile(
          'guard_ignore:\n  - rule: PAY-02\n    reason: "This route only forwards to a queue that checks signatures."',
        ),
      );
      expect(guardCheck(call)).toEqual({ code: 0, message: "" });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
