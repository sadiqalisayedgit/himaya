/**
 * Fixes and run-the-handler proofs for the payment checks (docs/CHECKS.md PAY-01 to PAY-05). Webhook
 * events in probes are signed with the test's own made-up secrets; the payment stand-ins check
 * signatures the way the real libraries do. No payment provider is ever called.
 */
import { Node, SyntaxKind, type CallExpression } from "ts-morph";
import type { Finding } from "../engine/finding.js";
import type { Schema } from "../engine/schema.js";
import type { Tree } from "../proofs/tree.js";
import type { FixPatch, FixSpec, Json } from "../proofs/types.js";
import { newMigration } from "../proofs/db.js";
import {
  USERS,
  effects,
  json,
  pays,
  razorpaySignature,
  rpcs,
  runCodeProbes,
  stripeSignature,
  urlFor,
  type CodeProbe,
  type HarnessCall,
  type HarnessResult,
} from "../proofs/code.js";
import {
  arr,
  handlerOf,
  helpers,
  obj,
  readRef,
  refJson,
  refOf,
  serverClient,
  str,
  adminClient,
  type HandlerRef,
} from "./code-common.js";
import {
  denoHandler,
  ensureImport,
  exportedFn,
  firstParam,
  parse,
  relSpec,
  type Fn,
} from "./code-edit.js";
import type { FileEdit } from "./diff.js";
import { PAY_FIX } from "../copy/fix-steps.js";

const done = (p: FixPatch | null) => Promise.resolve(p);

function handlerRefs(tree: Tree, findings: readonly Finding[]): HandlerRef[] {
  const out: HandlerRef[] = [];
  for (const f of findings) {
    const h = handlerOf(tree, f);
    if (!h) continue;
    const r = refOf(h);
    if (!out.some((x) => x.file === r.file && x.method === r.method)) out.push(r);
  }
  return out;
}

const fnOf = (sf: ReturnType<typeof parse>, ref: HandlerRef): Fn | null =>
  ref.kind === "edge" ? denoHandler(sf) : exportedFn(sf, ref.method);

/** The top-level statement of `fn`'s body that contains `node`. */
function topStatement(fn: Fn, node: Node): Node | null {
  const body = fn.getBody();
  if (!body || !Node.isBlock(body)) return null;
  let cur: Node | undefined = node;
  while (cur && cur.getParent() !== body) cur = cur.getParent();
  return cur ?? null;
}

const insertBefore = (fn: Fn, node: Node, text: string): boolean => {
  const body = fn.getBody();
  const stmt = topStatement(fn, node);
  if (!body || !Node.isBlock(body) || !stmt) return false;
  body.insertStatements(stmt.getChildIndex(), text);
  return true;
};

/** Schema tables with a primary key or unique columns, for the stand-in to refuse repeats. */
function uniqueMap(schema: Schema | null): Record<string, string[][]> {
  const out: Record<string, string[][]> = {};
  for (const t of schema?.tables ?? [])
    if (t.schema === "public" && (t.primaryKey.length || t.uniques.length))
      out[t.name] = [...(t.primaryKey.length ? [t.primaryKey] : []), ...t.uniques];
  return out;
}

// ---------- signed events (the test's own secrets) ----------

const ORDER = {
  id: "o-1",
  user_id: USERS.a.id,
  razorpay_order_id: "order_rzp_1",
  stripe_session_id: "cs_himaya_1",
  status: "pending",
  total_paise: 249900,
  amount_cents: 249900,
  total_cents: 249900,
  amount: 249900,
  total: 249900,
  currency: "INR",
  stripe_payment_intent_id: "pi_himaya_1",
  email: USERS.a.email,
};
const ORDER2 = {
  ...ORDER,
  id: "o-2",
  razorpay_order_id: "order_rzp_2",
  stripe_session_id: "cs_himaya_2",
};

function razorpayEvent(
  event: string,
  o: {
    amount?: number;
    currency?: string;
    order?: string;
    payment?: string;
    refund?: number;
    refundId?: string;
  } = {},
): Record<string, Json> {
  const payment = {
    id: o.payment ?? "pay_1",
    entity: "payment",
    order_id: o.order ?? "order_rzp_1",
    amount: o.amount ?? 249900,
    currency: o.currency ?? "INR",
    status: "captured",
    email: USERS.a.email,
    contact: "+919800000000",
  };
  const payload: Record<string, Json> = { payment: { entity: payment } };
  if (event.startsWith("refund"))
    payload.refund = {
      entity: {
        id: o.refundId ?? "rfnd_1",
        payment_id: payment.id,
        amount: o.refund ?? payment.amount,
        currency: payment.currency,
      },
    };
  if (event.includes("dispute"))
    payload.dispute = { entity: { id: "disp_1", payment_id: payment.id, amount: payment.amount } };
  return { entity: "event", event, payload, created_at: 1_760_000_000 };
}

const razorpayCall = (
  ref: HandlerRef,
  body: Record<string, Json>,
  opts: { sig?: string; eventId?: string; raw?: string } = {},
): HarnessCall => {
  const raw = opts.raw ?? json(body);
  return {
    kind: ref.kind === "edge" ? "edge" : "route",
    file: ref.file,
    method: "POST",
    url: urlFor(ref.file),
    headers: {
      "content-type": "application/json",
      "x-razorpay-signature": opts.sig ?? razorpaySignature(raw),
      "x-razorpay-event-id": opts.eventId ?? "evt_1",
    },
    body: raw,
    ...(ref.kind === "route" ? { params: {} } : {}),
  };
};

const paidEffects = (r: HarnessResult) =>
  effects(r).filter(
    (e) =>
      JSON.stringify(e.values ?? {}).includes('"paid"') ||
      JSON.stringify(e.values ?? {}).includes('"captured"'),
  );

// ---------- PAY-01 ----------

const PRICE_COLUMN =
  /^(price_paise|price_cents|unit_price_paise|unit_price_cents|price|unit_price|unit_amount|amount)$/;

function priceTable(schema: Schema | null): { table: string; column: string } | null {
  // The catalogue first (products, plans), never a table of what was ordered.
  const rank = (n: string) => (/^(products?|plans?|prices?|catalog|skus?|items)$/i.test(n) ? 0 : 1);
  const tables = [...(schema?.tables ?? [])].sort((a, b) => rank(a.name) - rank(b.name));
  for (const t of tables) {
    if (
      t.schema !== "public" ||
      /order|cart|invoice|payment/i.test(t.name) ||
      !/product|item|plan|price|catalog|sku/i.test(t.name)
    )
      continue;
    const c = t.columns.find((x) => PRICE_COLUMN.test(x.name));
    if (c) return { table: t.name, column: c.name };
  }
  return null;
}

const pay01: FixSpec = {
  checkId: "PAY-01",
  kind: "code",
  core: 5,
  steps: PAY_FIX.pay01,
  async params(findings, tree) {
    const price = priceTable(await tree.schema());
    return {
      handlers: handlerRefs(tree, findings).map(refJson),
      table: price?.table ?? "",
      column: price?.column ?? "",
    };
  },
  probes(tree, params) {
    const p = obj(params);
    const table = str(p.table) || "products";
    const column = str(p.column) || "price_paise";
    const db = {
      [table]: [
        {
          id: "00000000-0000-4000-8000-000000000101",
          name: "Rose hamper",
          active: true,
          [column]: 249900,
        },
        {
          id: "00000000-0000-4000-8000-000000000102",
          name: "Tea set",
          active: true,
          [column]: 99900,
        },
      ],
    };
    const expected = 2 * 249900;
    const probes: CodeProbe[] = [];
    for (const raw of arr(p.handlers)) {
      const ref = readRef(raw);
      const buy = (body: Record<string, Json>): HarnessCall => ({
        kind: "route",
        file: ref.file,
        method: "POST",
        url: urlFor(ref.file),
        headers: { "content-type": "application/json" },
        body: json({ email: USERS.a.email, ...body }),
        params: {},
      });
      const orders = (r: HarnessResult) =>
        pays(r, /(orders|sessions|paymentIntents|paymentLinks|invoices)\.create$/);
      const amounts = (r: HarnessResult) =>
        orders(r).map((o) => Number(obj(o.args).amount ?? obj(o.args).amount_total ?? NaN));
      const rightOrNone = (want: number) => (r: HarnessResult) =>
        amounts(r).every((a) => a === want);
      const none = (r: HarnessResult) => orders(r).length === 0;
      const cart = [{ productId: "00000000-0000-4000-8000-000000000101", quantity: 2 }];
      const carts: [string, Record<string, Json>, (r: HarnessResult) => boolean][] = [
        ["a cart that says it costs one paisa", { items: cart, amount: 1 }, rightOrNone(expected)],
        [
          "a cart with a changed unit price",
          {
            items: [
              {
                productId: "00000000-0000-4000-8000-000000000101",
                quantity: 2,
                price: 100,
                price_paise: 100,
                unitPrice: 100,
              },
            ],
            amount: 200,
          },
          rightOrNone(expected),
        ],
        [
          "a cart with a negative quantity",
          {
            items: [...cart, { productId: "00000000-0000-4000-8000-000000000102", quantity: -5 }],
            amount: expected - 5 * 99900,
          },
          none,
        ],
        [
          "a cart with a zero quantity",
          {
            items: [{ productId: "00000000-0000-4000-8000-000000000101", quantity: 0 }],
            amount: 0,
          },
          none,
        ],
        [
          "a cart with a product that doesn't exist",
          {
            items: [{ productId: "00000000-0000-4000-8000-0000000001ff", quantity: 1 }],
            amount: 1,
          },
          none,
        ],
        [
          "a cart with half a hamper",
          {
            items: [{ productId: "00000000-0000-4000-8000-000000000101", quantity: 0.5 }],
            amount: 124950,
          },
          none,
        ],
        [
          "a cart that changes the currency",
          { items: cart, amount: expected / 80, currency: "USD" },
          (r: HarnessResult) =>
            orders(r).every((o) => obj(o.args).currency !== "USD") && rightOrNone(expected)(r),
        ],
      ];
      for (const [name, body, judge] of carts)
        probes.push({
          name: `${name} could be charged a price the server didn't set`,
          legit: false,
          case: { db, calls: [buy(body)] },
          judge,
        });
      probes.push({
        name: "a normal cart is charged the server's total",
        legit: true,
        case: { db, calls: [buy({ items: cart, amount: expected })] },
        judge: (r) => amounts(r).length === 1 && amounts(r)[0] === expected,
      });
    }
    return runCodeProbes(tree, probes);
  },
  async patch(findings, tree) {
    const price = priceTable(await tree.schema());
    const client = serverClient(tree) ?? adminClient(tree);
    if (!price || !client) return null;
    const edits: FileEdit[] = [];
    for (const ref of handlerRefs(tree, findings)) {
      const before = tree.text(ref.file);
      if (before === null) return null;
      const sf = parse(ref.file, before);
      const fn = fnOf(sf, ref);
      if (!fn) return null;
      const create = fn
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .find((c) =>
          /\.(orders|sessions|paymentIntents)\.create$/.test(c.getExpression().getText()),
        );
      const opts = create?.getArguments()[0];
      if (!create || !opts || !Node.isObjectLiteralExpression(opts)) return null;
      const amount = opts.getProperty("amount");
      if (!amount || !Node.isPropertyAssignment(amount)) return null;
      // Where the cart's items come from: body.items, or a destructured items.
      const decl = fn
        .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
        .find((d) => /\.json\(\)/.test(d.getInitializer()?.getText() ?? ""));
      if (!decl) return null;
      const nameNode = decl.getNameNode();
      const items = Node.isIdentifier(nameNode)
        ? `${nameNode.getText()}.items`
        : Node.isObjectBindingPattern(nameNode) &&
            nameNode.getElements().some((e) => e.getName() === "items")
          ? "items"
          : null;
      if (!items) return null;
      const isClientFn = !/SERVICE_ROLE|SECRET_KEY/.test(tree.text(client.file) ?? "");
      const local = ensureImport(sf, client.name, relSpec(ref.file, client.file, false));
      const db = isClientFn ? `(await ${local}())` : local;
      const resp = ensureImport(sf, "NextResponse", "next/server");
      amount.setInitializer("himayaTotal");
      insertBefore(
        fn,
        create,
        `// Himaya PAY-01: the total comes from the server's own prices, never from the browser.
const himayaItems: { productId?: unknown; product_id?: unknown; id?: unknown; quantity?: unknown; qty?: unknown }[] = Array.isArray(${items}) ? ${items} : [];
const himayaIds = himayaItems.map((i) => String(i.productId ?? i.product_id ?? i.id ?? ""));
const { data: himayaPrices } = await ${db}.from("${price.table}").select("id, ${price.column}").in("id", himayaIds);
let himayaTotal = 0;
for (const [n, i] of himayaItems.entries()) {
  const found = (himayaPrices ?? []).find((x: { id: unknown }) => String(x.id) === himayaIds[n]) as { ${price.column}: number } | undefined;
  const quantity = Number(i.quantity ?? i.qty);
  if (!found || !Number.isInteger(quantity) || quantity < 1 || quantity > 100)
    return ${resp}.json({ error: "That cart isn't valid." }, { status: 400 });
  himayaTotal += found.${price.column} * quantity;
}
if (himayaItems.length === 0 || himayaTotal <= 0)
  return ${resp}.json({ error: "That cart isn't valid." }, { status: 400 });`,
      );
      edits.push({ path: ref.file, before, after: sf.getFullText() });
    }
    return { edits, humanSteps: [PAY_FIX.coupons] };
  },
};

// ---------- PAY-02 ----------

const STRIPE_EVENT = (
  session = "cs_himaya_1",
  o: { amount_total?: number; currency?: string } = {},
) => ({
  id: "evt_1",
  object: "event",
  type: "checkout.session.completed",
  data: {
    object: {
      id: session,
      object: "checkout.session",
      payment_status: "paid",
      amount_total: o.amount_total ?? 249900,
      currency: o.currency ?? "inr",
      client_reference_id: "o-1",
      payment_intent: "pi_himaya_1",
      metadata: { order_id: "o-1", orderId: "o-1" },
    },
  },
});

/** A module that exports a ready Stripe client (`export const stripe = new Stripe(…)`). */
function stripeModule(tree: Tree): { file: string; name: string } | null {
  for (const [file, sf] of tree.ctx.code().files)
    for (const v of sf.getVariableDeclarations())
      if (v.isExported() && /new\s+Stripe\s*\(/.test(v.getInitializer()?.getText() ?? ""))
        return { file, name: v.getName() };
  return null;
}

const pay02: FixSpec = {
  checkId: "PAY-02",
  kind: "code",
  steps: PAY_FIX.pay02,
  params: (findings, tree) =>
    Promise.resolve({ handlers: handlerRefs(tree, findings).map(refJson) }),
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const db = { orders: [{ ...ORDER }] };
      const body = json(STRIPE_EVENT());
      const send = (b: string, sig: string | null): HarnessCall => ({
        kind: ref.kind === "edge" ? "edge" : "route",
        file: ref.file,
        method: "POST",
        url: urlFor(ref.file),
        headers: {
          "content-type": "application/json",
          ...(sig === null ? {} : { "stripe-signature": sig }),
        },
        body: b,
        ...(ref.kind === "route" ? { params: {} } : {}),
      });
      const notPaid = (r: HarnessResult) => paidEffects(r).length === 0;
      for (const [name, call] of [
        ["an event with no signature", send(body, null)],
        ["an event with a wrong signature", send(body, "t=1760000000,v1=" + "0".repeat(64))],
        [
          "an event signed over a different body",
          send(body, stripeSignature(json(STRIPE_EVENT("cs_other")))),
        ],
        [
          "a signed event whose body was changed afterwards",
          send(
            body.replace('"payment_status":"paid"', '"payment_status": "paid"'),
            stripeSignature(body),
          ),
        ],
      ] as const)
        probes.push({
          name: `${name} could mark an order paid`,
          legit: false,
          case: { db, calls: [call] },
          judge: notPaid,
        });
      probes.push({
        name: "a correctly signed event still marks the order paid",
        legit: true,
        case: { db, calls: [send(body, stripeSignature(body))] },
        judge: (r) => paidEffects(r).length > 0,
      });
    }
    return runCodeProbes(tree, probes);
  },
  patch(findings, tree) {
    const edits: FileEdit[] = [];
    const human: string[] = [PAY_FIX.webhookSecret];
    for (const ref of handlerRefs(tree, findings)) {
      const before = tree.text(ref.file);
      if (before === null) return done(null);
      const sf = parse(ref.file, before);
      const fn = fnOf(sf, ref);
      if (!fn) return done(null);
      const req = firstParam(fn) ?? "req";
      const decl = fn
        .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
        .find((d) => /\.json\(\)/.test(d.getInitializer()?.getText() ?? ""));
      const stmt = decl?.getVariableStatement();
      if (!decl || !stmt) return done(null);
      const name = decl.getName();
      const h = helpers(tree, (p) => tree.text(p), ref.file);
      for (const e of h.edits)
        if (e.path.endsWith("security.ts") && !edits.some((x) => x.path === e.path)) edits.push(e);
      const security = ensureImport(sf, "securityEvent", h.security);
      if (ref.kind === "edge") {
        const stripe = sf
          .getVariableDeclarations()
          .find((v) => /new\s+Stripe\s*\(/.test(v.getInitializer()?.getText() ?? ""))
          ?.getName();
        const Stripe = sf
          .getImportDeclarations()
          .find((d) => /stripe/.test(d.getModuleSpecifierValue()))
          ?.getDefaultImport()
          ?.getText();
        if (!stripe || !Stripe) return done(null);
        stmt.replaceWithText(`// Himaya PAY-02: check Stripe's signature on the raw body before trusting anything in it.
const himayaRaw = await ${req}.text();
let ${name}: ReturnType<typeof ${stripe}.webhooks.constructEvent>;
try {
  ${name} = await ${stripe}.webhooks.constructEventAsync(himayaRaw, ${req}.headers.get("stripe-signature") ?? "", Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "", undefined, ${Stripe}.createSubtleCryptoProvider());
} catch {
  ${security}("webhook.bad_signature", { provider: "stripe" });
  return new Response(JSON.stringify({ error: "Bad signature." }), { status: 400, headers: { "content-type": "application/json" } });
}`);
      } else {
        const mod = stripeModule(tree);
        let stripe: string;
        if (mod) stripe = ensureImport(sf, mod.name, relSpec(ref.file, mod.file, false));
        else {
          const S = ensureImport(sf, "Stripe", "stripe", true);
          stmt.replaceWithText(`${stmt.getText()}`);
          fn.getSourceFile().insertStatements(
            sf.getImportDeclarations().length,
            `const himayaStripe = new ${S}(process.env.STRIPE_SECRET_KEY ?? "");`,
          );
          stripe = "himayaStripe";
        }
        const resp = ensureImport(sf, "NextResponse", "next/server");
        stmt.replaceWithText(`// Himaya PAY-02: check Stripe's signature on the raw body before trusting anything in it.
const himayaRaw = await ${req}.text();
let ${name}: ReturnType<typeof ${stripe}.webhooks.constructEvent>;
try {
  ${name} = ${stripe}.webhooks.constructEvent(himayaRaw, ${req}.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET ?? "");
} catch {
  ${security}("webhook.bad_signature", { provider: "stripe" });
  return ${resp}.json({ error: "Bad signature." }, { status: 400 });
}`);
      }
      edits.push({ path: ref.file, before, after: sf.getFullText() });
    }
    return done({ edits, humanSteps: human });
  },
};

// ---------- PAY-03 ----------

const AMOUNT_COLUMN = /^(total_paise|total_cents|amount_paise|amount_cents|total|amount)$/;

/** The `.update({ status: "paid" })` chain in a handler, and the object the payment's values come from. */
function paidUpdate(fn: Fn): { top: CallExpression; payment: string } | null {
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const e = call.getExpression();
    if (!Node.isPropertyAccessExpression(e) || e.getName() !== "update") continue;
    if (
      !/status["']?\s*:\s*["'`](paid|captured|completed)/.test(
        call.getArguments()[0]?.getText() ?? "",
      )
    )
      continue;
    // Climb to the eq() that names the provider's order and read which object it comes from.
    let top: Node = call;
    let payment: string | null = null;
    for (;;) {
      const parent = top.getParent();
      const grand = parent?.getParent();
      if (
        !parent ||
        !Node.isPropertyAccessExpression(parent) ||
        !grand ||
        !Node.isCallExpression(grand)
      )
        break;
      if (/^(select|single|maybeSingle|then)$/.test(parent.getName())) break;
      if (parent.getName() === "eq")
        payment ??= /^([\w$]+)\./.exec(grand.getArguments()[1]?.getText() ?? "")?.[1] ?? null;
      top = grand;
    }
    if (payment && Node.isCallExpression(top)) return { top, payment };
  }
  return null;
}

/** A Stripe webhook delivery to a handler, signed with the test's own secret. */
function stripeCall(ref: HandlerRef, body: string): HarnessCall {
  return {
    kind: ref.kind === "edge" ? "edge" : "route",
    file: ref.file,
    method: "POST",
    url: urlFor(ref.file),
    headers: { "content-type": "application/json", "stripe-signature": stripeSignature(body) },
    body,
    ...(ref.kind === "route" ? { params: {} } : {}),
  };
}

/** A PaymentIntent event, for handlers that act on payment_intent.succeeded. */
const STRIPE_PI_EVENT = (o: { amount_received?: number; currency?: string } = {}) => ({
  id: "evt_pi_1",
  object: "event",
  type: "payment_intent.succeeded",
  data: {
    object: {
      id: "pi_himaya_1",
      object: "payment_intent",
      status: "succeeded",
      amount: o.amount_received ?? 249900,
      amount_received: o.amount_received ?? 249900,
      currency: o.currency ?? "inr",
      metadata: { order_id: "o-1", orderId: "o-1" },
    },
  },
});

/**
 * Whether a handler takes Stripe's webhooks: it checks Stripe's signature or reads Stripe's event
 * types, not merely mentions the word (a stripe_customer_id column doesn't count).
 */
const STRIPE_WEBHOOK =
  /constructEvent(Async)?\s*\(|stripe-signature|checkout\.session\.\w+|payment_intent\.\w+/;
const stripeHandler = (tree: Tree, ref: HandlerRef) =>
  STRIPE_WEBHOOK.test(tree.text(ref.file) ?? "");
/** Whether a Stripe handler acts on PaymentIntents rather than Checkout Sessions. */
const intentHandler = (text: string) =>
  /payment_intent\.succeeded/.test(text) && !/checkout\.session/.test(text);

const pay03: FixSpec = {
  checkId: "PAY-03",
  kind: "code",
  steps: PAY_FIX.pay03,
  params: (findings, tree) =>
    Promise.resolve({ handlers: handlerRefs(tree, findings).map(refJson) }),
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const notPaid = (r: HarnessResult) => paidEffects(r).length === 0;
      if (stripeHandler(tree, ref)) {
        // Stripe: a signed checkout.session.completed with the wrong amount or currency, or for
        // an order that's no longer waiting for payment.
        const deliverStripe = (
          o: { amount_total?: number; currency?: string } = {},
          order: Record<string, Json> = ORDER,
        ) => ({
          db: { orders: [{ ...order }] },
          calls: [
            stripeCall(
              ref,
              json(
                intentHandler(tree.text(ref.file) ?? "")
                  ? STRIPE_PI_EVENT({
                      ...(o.amount_total === undefined ? {} : { amount_received: o.amount_total }),
                      ...(o.currency === undefined ? {} : { currency: o.currency }),
                    })
                  : STRIPE_EVENT("cs_himaya_1", o),
              ),
            ),
          ],
        });
        for (const [name, c] of [
          ["a 1-unit payment for a 2,499-unit order", deliverStripe({ amount_total: 100 })],
          ["the right amount in the wrong currency", deliverStripe({ currency: "usd" })],
          [
            "a payment for an order that was cancelled",
            deliverStripe({}, { ...ORDER, status: "cancelled" }),
          ],
          [
            "a payment for an order that was refunded",
            deliverStripe({}, { ...ORDER, status: "refunded" }),
          ],
        ] as const)
          probes.push({
            name: `${name} could mark it paid`,
            legit: false,
            case: c,
            judge: notPaid,
          });
        probes.push({
          name: "the exact amount and currency for a pending order still marks it paid",
          legit: true,
          case: deliverStripe(),
          judge: (r) => paidEffects(r).length > 0,
        });
        continue;
      }
      const deliver = (event: Record<string, Json>, order: Record<string, Json> = ORDER) => ({
        db: { orders: [{ ...order }] },
        calls: [razorpayCall(ref, event)],
      });
      for (const [name, c] of [
        [
          "a ₹1 payment for a ₹2,499 order",
          deliver(razorpayEvent("payment.captured", { amount: 100 })),
        ],
        [
          "the right amount in the wrong currency",
          deliver(razorpayEvent("payment.captured", { currency: "USD" })),
        ],
        [
          "a payment for an order that was cancelled",
          deliver(razorpayEvent("payment.captured"), { ...ORDER, status: "cancelled" }),
        ],
        [
          "a payment for an order that was refunded",
          deliver(razorpayEvent("payment.captured"), { ...ORDER, status: "refunded" }),
        ],
      ] as const)
        probes.push({ name: `${name} could mark it paid`, legit: false, case: c, judge: notPaid });
      probes.push({
        name: "the exact amount and currency for a pending order still marks it paid",
        legit: true,
        case: deliver(razorpayEvent("payment.captured")),
        judge: (r) => paidEffects(r).length > 0,
      });
    }
    return runCodeProbes(tree, probes);
  },
  async patch(findings, tree) {
    const schema = await tree.schema();
    const orders = schema?.tables.find((t) => t.schema === "public" && t.name === "orders");
    const amountCol = orders?.columns.find((c) => AMOUNT_COLUMN.test(c.name))?.name;
    const hasCurrency = orders?.columns.some((c) => c.name === "currency");
    const hasStatus = orders?.columns.some((c) => c.name === "status");
    if (!amountCol || !hasCurrency) return null;
    const edits: FileEdit[] = [];
    for (const ref of handlerRefs(tree, findings)) {
      const before = tree.text(ref.file);
      if (before === null) return null;
      const sf = parse(ref.file, before);
      const fn = fnOf(sf, ref);
      const u = fn && paidUpdate(fn);
      if (!u) return null;
      // Stripe names the paid amount amount_total (a Checkout Session) or amount_received (a
      // PaymentIntent), and writes currencies in lower case.
      const stripe = STRIPE_WEBHOOK.test(before);
      const amountField = !stripe
        ? "amount"
        : /payment_intent\./.test(before) && !/checkout\.session/.test(before)
          ? "amount_received"
          : "amount_total";
      // Stripe writes currencies in lower case. ilike without wildcards is a case-insensitive
      // equality here, and the value comes from a payload whose signature was already checked.
      const currency = stripe
        ? `.ilike("currency", ${u.payment}.currency ?? "")`
        : `.eq("currency", ${u.payment}.currency)`;
      u.top.replaceWithText(
        `${u.top.getText()}\n      // Himaya PAY-03: only the exact amount and currency, and only an order still waiting for payment.\n      .eq("${amountCol}", ${u.payment}.${amountField})\n      ${currency}${hasStatus ? `\n      .eq("status", "pending")` : ""}`,
      );
      edits.push({ path: ref.file, before, after: sf.getFullText() });
    }
    const stripeFix = findings.some((f) => STRIPE_WEBHOOK.test(tree.text(f.location.file) ?? ""));
    return { edits, humanSteps: [PAY_FIX.review, ...(stripeFix ? [PAY_FIX.stripeTotal] : [])] };
  },
};

// ---------- PAY-04 ----------

const EVENTS_TABLE = "processed_payment_events";

function eventsMigration(tree: Tree): FileEdit {
  return newMigration(tree, "payment-events", [
    "-- Himaya fix for PAY-04 and PAY-05: each payment event is acted on once.",
    `create table if not exists public.${EVENTS_TABLE} (`,
    "  event_id text primary key,",
    "  processed_at timestamptz not null default now()",
    ");",
    `alter table public.${EVENTS_TABLE} enable row level security;`,
    `-- No rules: only the server (service role) reads or writes it.`,
  ]);
}

/** The first database write or rpc in a handler, and the client it goes through. */
function firstEffect(fn: Fn): { call: CallExpression; client: string } | null {
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const e = call.getExpression();
    if (
      !Node.isPropertyAccessExpression(e) ||
      !/^(update|insert|upsert|delete|rpc)$/.test(e.getName())
    )
      continue;
    const root = /^([\w$]+)/.exec(e.getText())?.[1];
    if (root) return { call, client: root };
  }
  return null;
}

const pay04: FixSpec = {
  checkId: "PAY-04",
  kind: "code",
  steps: PAY_FIX.pay04,
  params: (findings, tree) =>
    Promise.resolve({ handlers: handlerRefs(tree, findings).map(refJson) }),
  async probes(tree, params) {
    const unique = uniqueMap(await tree.schema());
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const db = () => ({ orders: [{ ...ORDER }, { ...ORDER2 }] });
      const paid = razorpayEvent("payment.captured");
      const twice = (n: number, id = "evt_1") =>
        Array.from({ length: n }, () => razorpayCall(ref, paid, { eventId: id }));
      const once = (r: HarnessResult) => rpcs(r).length <= 1 && paidEffects(r).length <= 1;
      for (const [name, calls] of [
        ["the same payment event delivered twice", twice(2)],
        ["the same payment event delivered three times", twice(3)],
        [
          "the same event delivered again with its signature header unchanged",
          [
            ...twice(1),
            razorpayCall(ref, paid, { eventId: "evt_1", sig: razorpaySignature(json(paid)) }),
          ],
        ],
      ] as const)
        probes.push({
          name: `${name} could take effect more than once`,
          legit: false,
          case: { db: db(), unique, calls: [...calls] },
          judge: once,
        });
      probes.push({
        name: "two different payments both take effect",
        legit: true,
        case: {
          db: db(),
          unique,
          calls: [
            razorpayCall(ref, paid, { eventId: "evt_1" }),
            razorpayCall(
              ref,
              razorpayEvent("payment.captured", { order: "order_rzp_2", payment: "pay_2" }),
              { eventId: "evt_2" },
            ),
          ],
        },
        judge: (r) => paidEffects(r).length === 2,
      });
    }
    return runCodeProbes(tree, probes);
  },
  patch(findings, tree) {
    const edits: FileEdit[] = [eventsMigration(tree)];
    for (const ref of handlerRefs(tree, findings)) {
      const before = tree.text(ref.file);
      if (before === null) return done(null);
      const sf = parse(ref.file, before);
      const fn = fnOf(sf, ref);
      const first = fn && firstEffect(fn);
      if (!fn || !first) return done(null);
      const req = firstParam(fn) ?? "req";
      const stripe = /stripe/i.test(before);
      const raw = fn
        .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
        .find((d) => /\.text\(\)/.test(d.getInitializer()?.getText() ?? ""))
        ?.getName();
      const id = stripe
        ? "event.id"
        : `${req}.headers.get("x-razorpay-event-id") ?? ${raw ?? "JSON.stringify(event)"}`;
      const reply =
        ref.kind === "edge"
          ? `new Response(JSON.stringify({ ok: true, repeat: true }), { headers: { "content-type": "application/json" } })`
          : `${ensureImport(sf, "NextResponse", "next/server")}.json({ ok: true, repeat: true })`;
      if (
        !insertBefore(
          fn,
          first.call,
          `// Himaya PAY-04: record each event once, before acting on it; a repeat changes nothing.
const { error: himayaRepeat } = await ${first.client}.from("${EVENTS_TABLE}").insert({ event_id: ${id} });
if (himayaRepeat) return ${reply};`,
        )
      )
        return done(null);
      edits.push({ path: ref.file, before, after: sf.getFullText() });
    }
    return done({ edits, humanSteps: [] });
  },
};

// ---------- PAY-05 ----------

/** The grant in a payment handler: `client.rpc("add_loyalty_points", { uid: X, points: Y })`. */
function grantCall(
  fn: Fn,
): { call: CallExpression; name: string; user: string; amountKey: string } | null {
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const e = call.getExpression();
    if (!Node.isPropertyAccessExpression(e) || e.getName() !== "rpc") continue;
    const name = call.getArguments()[0]?.getText().slice(1, -1) ?? "";
    const args = call.getArguments()[1];
    if (
      !/loyalty|points?|credits?|wallet|reward|balance/i.test(name) ||
      !args ||
      !Node.isObjectLiteralExpression(args)
    )
      continue;
    let user = "";
    let amountKey = "";
    for (const p of args.getProperties()) {
      if (!Node.isPropertyAssignment(p) && !Node.isShorthandPropertyAssignment(p)) continue;
      const k = p.getName();
      if (/uid|user/i.test(k)) user = k;
      else amountKey = k;
    }
    if (user && amountKey) return { call, name, user, amountKey };
  }
  return null;
}

const pay05: FixSpec = {
  checkId: "PAY-05",
  kind: "code",
  steps: PAY_FIX.pay05,
  params(findings, tree) {
    const out: Json[] = [];
    for (const ref of handlerRefs(tree, findings)) {
      const sf = parse(ref.file, tree.text(ref.file) ?? "");
      const fn = fnOf(sf, ref);
      const g = fn && grantCall(fn);
      if (g)
        out.push({
          ...(refJson(ref) as Record<string, Json>),
          rpc: g.name,
          user: g.user,
          amount: g.amountKey,
        });
    }
    return Promise.resolve({ handlers: out });
  },
  async probes(tree, params) {
    const unique = uniqueMap(await tree.schema());
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const rpc = str(obj(raw).rpc);
      const userKey = str(obj(raw).user);
      const amountKey = str(obj(raw).amount);
      const net = (r: HarnessResult) =>
        rpcs(r, rpc)
          .filter((e) => obj(e.args)[userKey] === USERS.a.id)
          .reduce((sum, e) => sum + Number(obj(e.args)[amountKey] ?? 0), 0);
      const granted = 24;
      const pay = razorpayCall(ref, razorpayEvent("payment.captured"), { eventId: "evt_pay" });
      const refund = (
        event: string,
        o: { refund?: number; refundId?: string } = {},
        id = "evt_refund",
      ) => razorpayCall(ref, razorpayEvent(event, o), { eventId: id });
      const db = () => ({ orders: [{ ...ORDER }] });
      for (const [name, calls, judge] of [
        ["a full refund", [pay, refund("refund.processed")], (r: HarnessResult) => net(r) === 0],
        ["a dispute", [pay, refund("payment.dispute.created")], (r: HarnessResult) => net(r) === 0],
        [
          "the same refund delivered twice",
          [pay, refund("refund.processed"), refund("refund.processed", {}, "evt_refund_2")],
          (r: HarnessResult) => net(r) === 0,
        ],
        [
          "a refund announced as refund.created",
          [pay, refund("refund.created")],
          (r: HarnessResult) => net(r) === 0,
        ],
        [
          "a half refund",
          [pay, refund("refund.processed", { refund: 124950 })],
          (r: HarnessResult) => net(r) > 0 && net(r) < granted,
        ],
      ] as const)
        probes.push({
          name: `after ${name}, the customer could keep rewards the payment gave`,
          legit: false,
          case: { db: db(), unique, calls: [...calls] },
          judge,
        });
      probes.push({
        name: "a paid order with no refund keeps its rewards",
        legit: true,
        case: { db: db(), unique, calls: [pay] },
        judge: (r) => net(r) === granted,
      });
    }
    return runCodeProbes(tree, probes);
  },
  async patch(findings, tree) {
    const schema = await tree.schema();
    const edits: FileEdit[] = [];
    if (!schema?.tables.some((t) => t.name === EVENTS_TABLE)) edits.push(eventsMigration(tree));
    for (const ref of handlerRefs(tree, findings)) {
      const before = tree.text(ref.file);
      if (before === null) return null;
      const sf = parse(ref.file, before);
      const fn = fnOf(sf, ref);
      const g = fn && grantCall(fn);
      if (!fn || !g) return null;
      // The record the grant reads (`order`) and how the payment branch loaded it.
      const branch = g.call.getFirstAncestor(
        (a) =>
          Node.isIfStatement(a) &&
          /payment\.captured|order\.paid/.test(a.getExpression().getText()),
      );
      if (!branch || !Node.isIfStatement(branch)) return null;
      const load = branch
        .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
        .find((d) => /\.from\(\s*["'`]orders["'`]/.test(d.getInitializer()?.getText() ?? ""));
      const update = load?.getInitializer()?.getText() ?? "";
      const recordName = load
        ? (/data\s*:\s*([\w$]+)/.exec(load.getNameNode().getText())?.[1] ?? "")
        : "";
      const select = /\.select\(\s*(["'`][^"'`]*["'`])/.exec(update)?.[1] ?? '"*"';
      const client = /^(await\s+)?([\w$]+)/.exec(update)?.[2] ?? "";
      const paymentColumn = /["']?(\w*payment_id)["']?\s*:/.exec(update)?.[1];
      if (!recordName || !client || !paymentColumn) return null;
      // Values the grant computes from the record (`const points = …`), copied as they are.
      const grantBlock = g.call.getFirstAncestor((a) => Node.isBlock(a));
      const computed = (grantBlock ? grantBlock.getStatements() : [])
        .filter((s) => Node.isVariableStatement(s) && s.getPos() < g.call.getPos())
        .map((s) => s.getText());
      const args = g.call.getArguments()[1];
      const amountExpr =
        args && Node.isObjectLiteralExpression(args)
          ? (args
              .getProperty(g.amountKey)
              ?.getText()
              .replace(/^[\w$]+\s*:\s*/, "") ?? g.amountKey)
          : g.amountKey;
      const userExpr =
        args && Node.isObjectLiteralExpression(args)
          ? (args
              .getProperty(g.user)
              ?.getText()
              .replace(/^[\w$]+\s*:\s*/, "") ?? g.user)
          : g.user;
      const event = /([\w$]+)\.event\s*===/.exec(branch.getExpression().getText())?.[1] ?? "event";
      branch.replaceWithText(`${branch.getText()}

// Himaya PAY-05: a refund or dispute takes back what the payment gave, once per refund.
if (${event}.event === "refund.processed" || ${event}.event === "refund.created" || ${event}.event === "payment.dispute.created") {
  const himayaRefund = ${event}.payload.refund?.entity ?? ${event}.payload.dispute?.entity;
  const himayaPaymentId = himayaRefund?.payment_id ?? ${event}.payload.payment?.entity?.id;
  const { error: himayaRepeat } = await ${client}.from("${EVENTS_TABLE}").insert({ event_id: \`refund:\${himayaRefund?.id ?? himayaPaymentId}\` });
  if (!himayaRepeat) {
    const { data: ${recordName} } = await ${client}.from("orders").select(${select}).eq("${paymentColumn}", himayaPaymentId).single();
    if (${recordName}?.user_id) {
      ${computed.join("\n      ")}
      const himayaPaid = Number(${event}.payload.payment?.entity?.amount ?? himayaRefund?.amount ?? 0);
      const himayaShare = himayaPaid > 0 ? Math.min(1, Number(himayaRefund?.amount ?? himayaPaid) / himayaPaid) : 1;
      await ${client}.rpc("${g.name}", { ${g.user}: ${userExpr}, ${g.amountKey}: -Math.floor(${amountExpr} * himayaShare) });
    }
  }
}`);
      edits.push({ path: ref.file, before, after: sf.getFullText() });
    }
    return { edits, humanSteps: [PAY_FIX.pending] };
  },
};

export const PAY_SPECS: readonly FixSpec[] = [pay01, pay02, pay03, pay04, pay05];
