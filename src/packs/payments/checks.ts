/**
 * PAY-01 to PAY-05 (docs/CHECKS.md: Payments), for Razorpay and Stripe: prices taken from the
 * browser, webhooks without a signature check, orders marked paid without matching the amount and
 * currency, payment events processed twice, and refunds that leave rewards behind. One set of
 * checks serves both providers (the scan runs a shared check once); static, nothing here runs code.
 */
import { Node, SyntaxKind, type CallExpression } from "ts-morph";
import type { Check } from "../../engine/packs.js";
import type { ScanContext } from "../../engine/context.js";
import type { Finding } from "../../engine/finding.js";
import type { CodeModel } from "../../engine/project.js";
import { makeFinding } from "../../engine/make-finding.js";
import {
  requestTaint,
  supabaseChains,
  taintIn,
  type RouteHandler,
  type SupabaseChain,
} from "../../engine/code.js";
import { copyFor, PAY_TEXT } from "../../copy/checks.js";
import { authHelpers, checksLogin, resolveCall } from "../nextjs/auth.js";
import { serverFunctions } from "../nextjs/checks/access.js";

const PAYMENT_CREATE =
  /(^|\.)(orders\.create|checkout\.sessions\.create|paymentIntents\.create|paymentLinks\.create|invoices\.create)$/;
/** Keys that carry an amount of money. Stripe's `price` is a Price ID chosen from the catalog, not an amount. */
const AMOUNT_KEYS = new Set(["amount", "unit_amount", "total", "subtotal", "amount_total"]);
/** Objects whose values are labels the provider stores, never charged. */
const LABEL_KEYS = /^(metadata|notes|description|receipt)$/;
const VERIFY_CALL =
  /(^|\.)(constructEvent(Async)?|validateWebhookSignature|validatePaymentVerification)$/;
const PAYMENT_EVENT =
  /["'`](payment\.(captured|authorized|failed)|order\.paid|checkout\.session\.completed|payment_intent\.succeeded|invoice\.paid|charge\.(succeeded|refunded)|refund\.(processed|created))["'`]/;
const REFUND_EVENT =
  /["'`](refund\.(processed|created)|charge\.refunded|charge\.dispute\.created)["'`]/;
/** Tables that record the payment itself (marking one paid is PAY-03's business, not a reward). */
const PAYMENT_TABLE =
  /(^|_)(orders?|payments?|invoices?|subscriptions?|bookings?|purchases?|checkouts?|carts?)$/i;
/** What an order can give: rewards, money-like balances, access and upgrades. */
const GRANT =
  /(?<![a-z])(?!credit_?card)(loyalty|points?|credits?|wallet|cashback|rewards?|referral|balance|coupon_uses|store_credit|entitlements?|access|enrol+ments?|plan|tier|upgrade)[a-z_]*/i;
const CASH_LIKE = /(wallet|credits?|cashback|balance|store_credit|withdraw)/i;
const REFUSES = /\b(return|throw)\b/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PAGE"]);

const within = (outer: Node, inner: Node) =>
  inner.getPos() >= outer.getPos() && inner.getEnd() <= outer.getEnd();

/** Which provider a finding belongs to, from the code itself. */
function packOf(ctx: ScanContext, text: string): "razorpay" | "stripe" {
  if (/razorpay/i.test(text)) return "razorpay";
  if (/stripe/i.test(text)) return "stripe";
  return ctx.discovered.razorpay ? "razorpay" : "stripe";
}

/** Writes (insert, update, upsert, delete) and database function calls inside `fn`, in order. */
function effectsIn(code: CodeModel, file: string, fn: Node): SupabaseChain[] {
  const sf = code.files.get(file);
  if (!sf) return [];
  return supabaseChains(file, sf)
    .filter(
      (ch) =>
        within(fn, ch.node) &&
        (ch.kind === "rpc" ||
          ch.ops.some((o) => ["insert", "update", "upsert", "delete"].includes(o.name))),
    )
    .sort((a, b) => a.node.getPos() - b.node.getPos());
}

/** Names a call's result is stored in (`const ok = …`, `const { error } = …`). */
function resultNames(call: Node): string[] {
  const decl = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  if (!decl || !within(decl, call)) return [];
  const name = decl.getNameNode();
  return Node.isIdentifier(name)
    ? [name.getText()]
    : name.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getNameNode().getText());
}

/** Whether `fn` refuses (returns or throws) on one of `names` before `beforePos`. */
function refusesOn(fn: Node, names: readonly string[], beforePos = Infinity): boolean {
  return fn
    .getDescendantsOfKind(SyntaxKind.IfStatement)
    .some(
      (s) =>
        s.getPos() < beforePos &&
        names.some((n) =>
          new RegExp(`\\b${n.replace(/[$]/g, "\\$")}\\b`).test(s.getExpression().getText()),
        ) &&
        REFUSES.test(s.getThenStatement().getText()),
    );
}

// ---------- webhooks and signatures ----------

type VerifyHelper = { throws: boolean };

/** Project functions that verify a webhook signature (the SDK, or an HMAC compared), keyed "file#name". */
function verifyHelpers(code: CodeModel): Map<string, VerifyHelper> {
  const out = new Map<string, VerifyHelper>();
  for (const [path, sf] of code.files)
    for (const fn of [...sf.getFunctions(), ...sf.getVariableDeclarations()]) {
      const name = fn.getName();
      if (!name) continue;
      const text = fn.getText();
      const sdk = fn
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .some((c) => VERIFY_CALL.test(c.getExpression().getText()));
      if (sdk || (/createHmac\s*\(/.test(text) && /timingSafeEqual|safeCompare|===/.test(text)))
        out.set(`${path}#${name}`, { throws: /\bthrow\b/.test(text) });
    }
  return out;
}

/** Whether a verify call stops the handler when the signature is wrong. */
function gates(fn: Node, call: CallExpression, helper: VerifyHelper | undefined): boolean {
  // The SDK's constructEvent throws on a bad signature; so does a helper that throws.
  if (/constructEvent(Async)?$/.test(call.getExpression().getText()) || helper?.throws) return true;
  const inIf = call.getFirstAncestor(
    (a) => Node.isIfStatement(a) && within(a.getExpression(), call),
  );
  if (inIf && Node.isIfStatement(inIf) && REFUSES.test(inIf.getThenStatement().getText()))
    return true;
  const names = resultNames(call);
  return names.length > 0 && refusesOn(fn, names);
}

type Verification = "verified" | "parsed-body" | "late" | "none";

/** Whether a handler checks the signature, and does it before changing anything, on the raw body. */
function verification(
  code: CodeModel,
  h: RouteHandler,
  helpers: Map<string, VerifyHelper>,
): Verification {
  const calls = h.fn.getDescendantsOfKind(SyntaxKind.CallExpression).filter((c) => {
    const helper = helpers.get(resolveCall(code, c) ?? "");
    return (VERIFY_CALL.test(c.getExpression().getText()) || helper) && gates(h.fn, c, helper);
  });
  const first = calls[0];
  if (!first) return "none";
  const effect = effectsIn(code, h.file, h.fn)[0];
  if (effect && effect.node.getPos() < first.getPos()) return "late";
  // Verifying a re-serialised body is itself a bug: the signature covers the raw bytes.
  const text = h.fn.getText();
  if (/\breq(uest)?\.json\(\)/.test(text) && !/\breq(uest)?\.(text|arrayBuffer)\(\)/.test(text))
    return "parsed-body";
  return "verified";
}

/** Route handlers that receive payment-provider events (only methods that carry a body). */
export function webhookHandlers(code: CodeModel): RouteHandler[] {
  return serverFunctions(code).filter((h) => {
    if (SAFE_METHODS.has(h.method)) return false;
    const fnText = h.fn.getText();
    const fileText = code.files.get(h.file)?.getFullText() ?? "";
    return (
      PAYMENT_EVENT.test(fnText) ||
      (/webhook/i.test(h.file) && /\b(stripe|razorpay)\b/i.test(fileText))
    );
  });
}

/** Server entry points that create a payment (checkout, plans, fees): hunt mode's payment flows. */
export function paymentFlows(code: CodeModel): RouteHandler[] {
  return serverFunctions(code).filter(
    (h) =>
      !SAFE_METHODS.has(h.method) &&
      h.fn
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .some((c) => PAYMENT_CREATE.test(c.getExpression().getText())),
  );
}

/** Handlers PAY-02 already reports: its missing signature check is the root problem there. */
function unverified(code: CodeModel): Set<string> {
  const helpers = verifyHelpers(code);
  return new Set(
    webhookHandlers(code)
      .filter((h) => verification(code, h, helpers) !== "verified")
      .map((h) => `${h.file}#${h.method}`),
  );
}

// ---------- PAY-01 ----------

/** Reading or parsing the request, which keeps its values the visitor's. */
const PASS_THROUGH =
  /^(await\s+)?(req|request)\.(json|formData|text)\(|^(await\s+)?[\w$.]+\.(parse|safeParse|parseAsync)\(|^(Number|parseInt|parseFloat|String|BigInt|Math\.\w+)\(|^JSON\.parse\(/;
const ARRAY_METHODS = /^(reduce|map|filter|find|at|slice|concat|flatMap|some|every)$/;
/** A callback that reads money from each element (`i.price * i.qty`), not a server-side lookup. */
const READS_MONEY = /\.(price|amount|unit_amount|total|cost|subtotal)\b/;

/** A project function that only converts its arguments (`toPaise(x)`): no lookups, no module data. */
function convertsOnly(code: CodeModel, call: CallExpression): boolean {
  const key = resolveCall(code, call);
  if (!key) return false;
  const [file = "", name = ""] = key.split("#");
  const sf = code.files.get(file);
  const decl = sf?.getFunction(name) ?? sf?.getVariableDeclaration(name)?.getInitializer();
  if (
    !sf ||
    !decl ||
    !(
      Node.isFunctionDeclaration(decl) ||
      Node.isArrowFunction(decl) ||
      Node.isFunctionExpression(decl)
    )
  )
    return false;
  const calls = decl.getDescendantsOfKind(SyntaxKind.CallExpression);
  if (
    calls.some(
      (c) =>
        !/^(Math\.\w+|Number|parseInt|parseFloat|String)$|\.(toFixed|toString)$/.test(
          c.getExpression().getText(),
        ),
    )
  )
    return false;
  const moduleNames = sf.getVariableDeclarations().map((v) => v.getName());
  const body = decl.getBody()?.getText() ?? "";
  return !moduleNames.some((n) => n !== name && new RegExp(`\\b${n}\\b`).test(body));
}

/**
 * Whether a value comes straight from the request: a request value, or a name assigned from one,
 * read, parsed or converted but not looked up. A value returned by a project function that looks
 * prices up (`priceCart(items)`) is the server's own calculation, even when the request chose the items.
 */
function fromRequest(
  code: CodeModel,
  fn: Node,
  expr: Node | undefined,
  tainted: (e: Node | undefined) => boolean,
  depth = 0,
): boolean {
  if (!expr || !tainted(expr) || depth > 5) return false;
  const again = (n: Node | undefined) => fromRequest(code, fn, n, tainted, depth + 1);
  const e = Node.isAwaitExpression(expr) ? expr.getExpression() : expr;
  if (Node.isCallExpression(e)) {
    const callee = e.getExpression();
    if (Node.isPropertyAccessExpression(callee) && ARRAY_METHODS.test(callee.getName()))
      return (
        again(callee.getExpression()) &&
        READS_MONEY.test(
          e
            .getArguments()
            .map((a) => a.getText())
            .join(" "),
        )
      );
    if (PASS_THROUGH.test(e.getText()) || convertsOnly(code, e))
      return (
        e.getArguments().some((a) => again(a)) || /^(await\s+)?(req|request)\./.test(e.getText())
      );
    return false;
  }
  if (Node.isIdentifier(e)) {
    const decl = fn
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((d) => d.getNameNode().getText().split(/\W+/).includes(e.getText()));
    const init = decl?.getInitializer();
    return init ? again(init) : true;
  }
  if (Node.isPropertyAccessExpression(e) || Node.isElementAccessExpression(e))
    return (
      again(e.getExpression()) ||
      !e.getExpression().getDescendantsOfKind(SyntaxKind.CallExpression).length
    );
  if (
    Node.isBinaryExpression(e) ||
    Node.isParenthesizedExpression(e) ||
    Node.isConditionalExpression(e) ||
    Node.isTemplateExpression(e) ||
    Node.isAsExpression(e) ||
    Node.isNonNullExpression(e)
  )
    return e.getChildren().some((ch) => again(ch));
  return true;
}

/** The value is compared with a server total and the request refused on a mismatch (CHECKS.md). */
function rejectedOnMismatch(fn: Node, value: Node): boolean {
  const text = value.getText();
  return fn.getDescendantsOfKind(SyntaxKind.IfStatement).some((s) => {
    if (s.getPos() > value.getPos() || !REFUSES.test(s.getThenStatement().getText())) return false;
    const cond = s.getExpression();
    return [cond, ...cond.getDescendants()].filter(Node.isBinaryExpression).some((b) => {
      const op = b.getOperatorToken().getText();
      if (op !== "!==" && op !== "!=") return false;
      const [l, r] = [b.getLeft().getText(), b.getRight().getText()];
      return (l === text && r !== text) || (r === text && l !== text);
    });
  });
}

/** Amount properties of a payment-creating call's options, skipping labels like metadata. */
function amountProps(obj: Node | undefined): { key: string; value: Node }[] {
  if (!obj || !Node.isObjectLiteralExpression(obj)) return [];
  const out: { key: string; value: Node }[] = [];
  const label = (n: Node) =>
    n
      .getAncestors()
      .some(
        (a) => Node.isPropertyAssignment(a) && LABEL_KEYS.test(a.getName().replace(/["']/g, "")),
      );
  for (const prop of obj.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
    const key = prop.getName().replace(/["']/g, "");
    const init = prop.getInitializer();
    if (AMOUNT_KEYS.has(key) && init && !label(prop)) out.push({ key, value: init });
  }
  for (const sh of obj.getDescendantsOfKind(SyntaxKind.ShorthandPropertyAssignment))
    if (AMOUNT_KEYS.has(sh.getName()) && !label(sh))
      out.push({ key: sh.getName(), value: sh.getNameNode() });
  return out;
}

type PriceHelper = { name: string; params: Map<number, string> };

/** Project functions that pass one of their parameters to the payment provider as an amount. */
function priceHelpers(code: CodeModel): Map<string, PriceHelper> {
  const out = new Map<string, PriceHelper>();
  for (const [path, sf] of code.files) {
    const fns: { name: string; fn: Node }[] = [];
    for (const f of sf.getFunctions()) {
      const n = f.getName();
      if (n) fns.push({ name: n, fn: f });
    }
    for (const v of sf.getVariableDeclarations()) {
      const init = v.getInitializer();
      if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)))
        fns.push({ name: v.getName(), fn: init });
    }
    for (const { name, fn } of fns) {
      if (!(
        Node.isFunctionDeclaration(fn) ||
        Node.isArrowFunction(fn) ||
        Node.isFunctionExpression(fn)
      ))
        continue;
      const creates = fn
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .filter((c) => PAYMENT_CREATE.test(c.getExpression().getText()));
      if (!creates.length) continue;
      const params = new Map<number, string>();
      fn.getParameters().forEach((p, i) => {
        const pn = p.getNameNode();
        const names = Node.isIdentifier(pn)
          ? [pn.getText()]
          : pn.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
        const tainted = taintIn(fn, () => false, names);
        for (const c of creates)
          for (const a of amountProps(c.getArguments()[0]))
            if (fromRequest(code, fn, a.value, tainted)) params.set(i, a.key);
      });
      if (params.size) out.set(`${path}#${name}`, { name, params });
    }
  }
  return out;
}

type BrowserPrice = { h: RouteHandler; node: Node; key: string; helper?: string };

/** Payment-creating calls whose amount comes from the request, per server function. */
export function browserPrices(code: CodeModel): BrowserPrice[] {
  const out: BrowserPrice[] = [];
  const helpers = priceHelpers(code);
  for (const h of serverFunctions(code)) {
    const tainted = requestTaint(h);
    const check = (obj: Node | undefined, node: Node) => {
      const hit = amountProps(obj).find(
        (a) => fromRequest(code, h.fn, a.value, tainted) && !rejectedOnMismatch(h.fn, a.value),
      );
      if (hit) out.push({ h, node, key: hit.key });
    };
    for (const call of h.fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (PAYMENT_CREATE.test(call.getExpression().getText())) {
        check(call.getArguments()[0], call);
        continue;
      }
      // A project helper that sends one of its arguments as the amount.
      const helper = helpers.get(resolveCall(code, call) ?? "");
      if (!helper) continue;
      for (const [i, key] of helper.params) {
        const arg = call.getArguments()[i];
        if (arg && fromRequest(code, h.fn, arg, tainted) && !rejectedOnMismatch(h.fn, arg)) {
          out.push({ h, node: call, key, helper: helper.name });
          break;
        }
      }
    }
    const sf = code.files.get(h.file);
    if (sf)
      for (const ch of supabaseChains(h.file, sf))
        if (ch.kind === "table" && ch.target === "orders" && within(h.fn, ch.node))
          for (const op of ch.ops) if (op.name === "insert") check(op.args[0], op.call);
  }
  return out;
}

export const pay01: Check = {
  id: "PAY-01",
  run(ctx) {
    const code = ctx.code();
    const helpers = authHelpers(code);
    const c = copyFor("PAY-01");
    return browserPrices(code).map(({ h, node, key, helper }) =>
      makeFinding(ctx, {
        checkId: "PAY-01",
        pack: packOf(ctx, (code.files.get(h.file)?.getFullText() ?? "") + h.file),
        tracks: ["TT-02"],
        file: h.file,
        line: node.getStartLineNumber(),
        anchor: `${h.method}:${key}`,
        title: c.says(""),
        explanation: c.explain(
          helper ? PAY_TEXT.pay01Helper(h.file, helper, key) : PAY_TEXT.pay01(h.file, key),
        ),
        evidence: node.getText().split("\n")[0] ?? "",
        exposure: checksLogin(code, helpers, h.fn) ? "authenticated" : "public",
        touches: ["payments"],
      }),
    );
  },
};

// ---------- PAY-02 ----------

export const pay02: Check = {
  id: "PAY-02",
  run(ctx) {
    const code = ctx.code();
    const helpers = verifyHelpers(code);
    const c = copyFor("PAY-02");
    const out: Finding[] = [];
    for (const h of webhookHandlers(code)) {
      const v = verification(code, h, helpers);
      if (v === "verified") continue;
      out.push(
        makeFinding(ctx, {
          checkId: "PAY-02",
          pack: packOf(ctx, (code.files.get(h.file)?.getFullText() ?? "") + h.file),
          tracks: ["TT-02"],
          file: h.file,
          line: h.line,
          anchor: h.method,
          title: c.says(""),
          explanation:
            v === "parsed-body"
              ? PAY_TEXT.pay02Parsed(h.file)
              : c.explain(v === "late" ? PAY_TEXT.pay02Late(h.file) : PAY_TEXT.pay02None(h.file)),
          evidence: h.method,
          exposure: "public",
          touches: ["payments"],
          ...(v === "parsed-body" ? { confidence: "likely" as const } : {}),
        }),
      );
    }
    return out;
  },
};

// ---------- PAY-03 ----------

const PAID =
  /status["']?\s*:\s*["'`](paid|completed|succeeded|captured)["'`]|\bpaid\s*:\s*true|\bis_paid\s*:\s*true/;

/** Every chain in `fn` that sets a payment record to paid. */
function paidChains(code: CodeModel, file: string, fn: Node): SupabaseChain[] {
  const sf = code.files.get(file);
  if (!sf) return [];
  return supabaseChains(file, sf).filter(
    (ch) =>
      ch.kind === "table" &&
      !!ch.target &&
      PAYMENT_TABLE.test(ch.target) &&
      within(fn, ch.node) &&
      ch.ops.some((op) => op.name === "update" && PAID.test(op.args[0]?.getText() ?? "")),
  );
}

/**
 * The paid update itself made conditional on the payment's value (`.update({ status: "paid" })
 * .eq("amount_cents", session.amount_total)`): the value must come from the payment, not from a
 * literal or from the stored record being updated.
 */
function chainConditional(fn: Node, ch: SupabaseChain, what: RegExp): boolean {
  const stored = storedRecords(fn);
  return ch.ops.some((o) => {
    if (o.name !== "eq" && o.name !== "ilike") return false;
    if (!what.test(o.args[0]?.getText() ?? "")) return false;
    const v = o.args[1];
    if (
      !v ||
      Node.isStringLiteral(v) ||
      Node.isNumericLiteral(v) ||
      Node.isNoSubstitutionTemplateLiteral(v)
    )
      return false;
    return !stored.some((n) => new RegExp(`\\b${n}\\b`).test(v.getText()));
  });
}

/** Where `fn` sets a payment record (order, invoice, booking…) to paid. */
function markedPaid(code: CodeModel, file: string, fn: Node): Node | null {
  const sf = code.files.get(file);
  if (!sf) return null;
  for (const ch of supabaseChains(file, sf)) {
    if (ch.kind !== "table" || !ch.target || !PAYMENT_TABLE.test(ch.target) || !within(fn, ch.node))
      continue;
    for (const op of ch.ops)
      if (op.name === "update" && PAID.test(op.args[0]?.getText() ?? "")) return op.call;
  }
  return null;
}

/** Variables holding a payment record read from the database (`const { data: order } = … .from("orders")`). */
function storedRecords(fn: Node): string[] {
  return fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration).flatMap((d) => {
    const init = d.getInitializer()?.getText() ?? "";
    const table = /\.from\(\s*["'`](\w+)["'`]\s*\)/.exec(init)?.[1];
    if (!table || !PAYMENT_TABLE.test(table) || !/\.select\(/.test(init)) return [];
    const name = d.getNameNode();
    if (Node.isIdentifier(name)) return [name.getText()];
    return name
      .getDescendantsOfKind(SyntaxKind.BindingElement)
      .map((b) => b.getNameNode().getText());
  });
}

/** Whether `fn` compares a payment value matching `what` with the stored record (or filters the read by it). */
function comparedWithStored(code: CodeModel, file: string, fn: Node, what: RegExp): boolean {
  const stored = storedRecords(fn);
  const mentions = (t: string) => stored.some((n) => new RegExp(`\\b${n}\\b`).test(t));
  const compared = fn.getDescendantsOfKind(SyntaxKind.BinaryExpression).some((b) => {
    if (!/^[!=]==?$/.test(b.getOperatorToken().getText()) || !what.test(b.getText())) return false;
    const [l, r] = [b.getLeft().getText(), b.getRight().getText()];
    return mentions(l) !== mentions(r);
  });
  if (compared) return true;
  const sf = code.files.get(file);
  return (
    !!sf &&
    supabaseChains(file, sf).some(
      (ch) =>
        within(fn, ch.node) &&
        !!ch.target &&
        PAYMENT_TABLE.test(ch.target) &&
        ch.ops.some((o) => o.name === "select") &&
        ch.ops.some((o) => o.name === "eq" && what.test(o.args[0]?.getText() ?? "")),
    )
  );
}

export const pay03: Check = {
  id: "PAY-03",
  run(ctx) {
    const code = ctx.code();
    const skip = unverified(code);
    const c = copyFor("PAY-03");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      if (skip.has(`${h.file}#${h.method}`)) continue;
      const node = markedPaid(code, h.file, h.fn);
      if (!node) continue;
      const amountCompared = comparedWithStored(code, h.file, h.fn, /amount|total/i);
      const currencyCompared = comparedWithStored(code, h.file, h.fn, /currency/i);
      // Every paid update must be covered: by a comparison with the stored order, or by being
      // conditional on the payment's own amount and currency.
      const chains = paidChains(code, h.file, h.fn);
      const covered = (ch: SupabaseChain) =>
        (amountCompared || chainConditional(h.fn, ch, /amount|total/i)) &&
        (currencyCompared || chainConditional(h.fn, ch, /currency/i));
      const amount =
        amountCompared || chains.every((ch) => chainConditional(h.fn, ch, /amount|total/i));
      const currency =
        currencyCompared || chains.every((ch) => chainConditional(h.fn, ch, /currency/i));
      if (chains.length ? chains.every(covered) : amount && currency) continue;
      out.push(
        makeFinding(ctx, {
          checkId: "PAY-03",
          pack: packOf(ctx, (code.files.get(h.file)?.getFullText() ?? "") + h.file),
          tracks: ["TT-02"],
          file: h.file,
          line: node.getStartLineNumber(),
          anchor: `${h.method}:paid`,
          title: c.says(""),
          explanation: c.explain(PAY_TEXT.pay03Missing(h.file, amount, currency)),
          evidence: node.getText().split("\n").join(" ").slice(0, 160),
          exposure: "public",
          touches: ["payments"],
        }),
      );
    }
    // Browser code that marks an order paid (a client-side payment callback alone).
    for (const [path, sf] of code.files) {
      if (!code.directives.get(path)?.has("use client")) continue;
      const node = markedPaid(code, path, sf);
      if (!node) continue;
      out.push(
        makeFinding(ctx, {
          checkId: "PAY-03",
          pack: packOf(ctx, sf.getFullText() + path),
          tracks: ["TT-02"],
          file: path,
          line: node.getStartLineNumber(),
          anchor: "browser:paid",
          title: c.says(""),
          explanation: PAY_TEXT.pay03Browser(path),
          evidence: node.getText().split("\n").join(" ").slice(0, 160),
          exposure: "public",
          touches: ["payments"],
        }),
      );
    }
    return out;
  },
};

// ---------- PAY-04 ----------

/** The handler records the event first (an insert, with its error checked) before any other change. */
function recordsFirst(
  fn: Node,
  effects: readonly SupabaseChain[],
  uniqueTables: ReadonlySet<string>,
): boolean {
  const first = effects[0];
  if (!first || first.kind !== "table" || !first.target) return false;
  const isRecord =
    /processed|(^|_)events?$|webhook/i.test(first.target) || uniqueTables.has(first.target);
  if (!isRecord || !first.ops.some((o) => o.name === "insert")) return false;
  if (first.ops.some((o) => o.name === "throwOnError")) return true;
  const next = effects[1];
  return refusesOn(fn, resultNames(first.node), next ? next.node.getPos() : Infinity);
}

/** A status check gates every effect: the paid update is conditional on the old status, and nothing else runs unless it matched. */
function stateGated(fn: Node, effects: readonly SupabaseChain[]): boolean {
  const first = effects[0];
  if (!first) return true;
  // `if (order.status !== "pending") return` before anything changes.
  const before = fn
    .getDescendantsOfKind(SyntaxKind.IfStatement)
    .some(
      (s) =>
        s.getPos() < first.node.getPos() &&
        /status\s*[!=]==?\s*["'`](pending|created|unpaid)["'`]|["'`](pending|created|unpaid)["'`]\s*[!=]==?\s*[\w.?]*status/.test(
          s.getExpression().getText(),
        ) &&
        REFUSES.test(s.getThenStatement().getText()),
    );
  if (before) return true;
  // `.update({ status: "paid" }).eq("status", "pending")` first, and the rest only if a row changed.
  const guarded =
    first.ops.some((o) => o.name === "update") &&
    first.ops.some((o) => o.name === "eq" && /["'`]status["'`]/.test(o.args[0]?.getText() ?? ""));
  if (!guarded) return false;
  const next = effects[1];
  return !next || refusesOn(fn, resultNames(first.node), next.node.getPos());
}

export const pay04: Check = {
  id: "PAY-04",
  async run(ctx) {
    const code = ctx.code();
    const schema = await ctx.schema();
    const skip = unverified(code);
    const c = copyFor("PAY-04");
    // Tables with a unique payment or event id: inserting there first makes a repeat harmless.
    const uniqueTables = new Set(
      (schema?.indexes ?? [])
        .filter(
          (i) =>
            /unique/i.test(i.definition) &&
            i.columns.some((col) => /(payment|event)_id$/.test(col)),
        )
        .map((i) => i.table),
    );
    const out: Finding[] = [];
    for (const h of webhookHandlers(code)) {
      if (skip.has(`${h.file}#${h.method}`)) continue;
      const effects = effectsIn(code, h.file, h.fn);
      if (!effects.length || recordsFirst(h.fn, effects, uniqueTables) || stateGated(h.fn, effects))
        continue;
      const first = effects[0];
      if (!first) continue;
      out.push(
        makeFinding(ctx, {
          checkId: "PAY-04",
          pack: packOf(ctx, (code.files.get(h.file)?.getFullText() ?? "") + h.file),
          tracks: ["TT-02"],
          file: h.file,
          line: first.line,
          anchor: `${h.method}:idempotency`,
          title: c.says(""),
          explanation: c.explain(h.file),
          evidence: first.node.getText().split("\n").join(" ").slice(0, 160),
          exposure: "public",
          touches: ["payments"],
        }),
      );
    }
    return out;
  },
};

// ---------- PAY-05 ----------

/** Parts of a handler that run for refunds or disputes: `if (… "refund.processed" …)` and `case "charge.refunded":`. */
function refundRegions(h: RouteHandler): Node[] {
  const out: Node[] = [];
  for (const s of h.fn.getDescendantsOfKind(SyntaxKind.IfStatement))
    if (REFUND_EVENT.test(s.getExpression().getText())) out.push(s.getThenStatement());
  for (const cl of h.fn.getDescendantsOfKind(SyntaxKind.CaseClause))
    if (REFUND_EVENT.test(cl.getExpression().getText())) out.push(cl);
  // A handler only for refunds or disputes.
  if (
    !out.length &&
    /refund|dispute/i.test(h.file) &&
    !PAYMENT_EVENT.test(h.fn.getText().replace(REFUND_EVENT, ""))
  )
    out.push(h.fn);
  return out;
}

/** What a write grants, if anything: a reward-like database function, or a reward table or column outside the payment records. */
function grantOf(ch: SupabaseChain): string | null {
  if (ch.kind === "rpc") return GRANT.exec(ch.target ?? "")?.[0] ?? null;
  if (ch.kind !== "table" || !ch.target || PAYMENT_TABLE.test(ch.target)) return null;
  const byTable = GRANT.exec(ch.target)?.[0];
  if (byTable) return byTable;
  for (const op of ch.ops) {
    if (!["insert", "update", "upsert"].includes(op.name)) continue;
    const obj = op.args[0];
    if (obj && Node.isObjectLiteralExpression(obj))
      for (const p of obj.getProperties()) {
        const key = (
          Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p) ? p.getName() : ""
        ).replace(/["']/g, "");
        const m = GRANT.exec(key);
        if (m) return m[0];
      }
  }
  return null;
}

/** A grant held as pending (until the return window closes) can't be kept after a refund. */
const heldPending = (ch: SupabaseChain) =>
  /\bpending\b/i.test(ch.ops.map((o) => o.args.map((a) => a.getText()).join(" ")).join(" "));

/** The stem a reversal would name: "loyalty_points" → "loyalty_point", "add_wallet_credit" → "wallet_credit". */
const stem = (what: string) => what.toLowerCase().replace(/s$/, "");

export const pay05: Check = {
  id: "PAY-05",
  run(ctx: ScanContext) {
    const code = ctx.code();
    const c = copyFor("PAY-05");
    const handlers = serverFunctions(code).filter(
      (h) =>
        !SAFE_METHODS.has(h.method) &&
        (PAYMENT_EVENT.test(h.fn.getText()) ||
          h.fn
            .getDescendantsOfKind(SyntaxKind.CallExpression)
            .some((x) => /validatePaymentVerification$/.test(x.getExpression().getText()))),
    );
    const regions = handlers.flatMap((h) => refundRegions(h).map((r) => ({ h, r })));
    // Writes in refund or dispute branches, as text, for matching reversals.
    const reversals = regions.flatMap(({ h, r }) =>
      effectsIn(code, h.file, r).map((ch) => ch.node.getText().toLowerCase()),
    );
    const out: Finding[] = [];
    for (const h of handlers) {
      const inRefund = (n: Node) => regions.some((x) => x.h === h && within(x.r, n));
      const grant = effectsIn(code, h.file, h.fn).find(
        (ch) => !inRefund(ch.node) && grantOf(ch) && !heldPending(ch),
      );
      if (!grant) continue;
      const what = grantOf(grant) ?? "reward";
      if (reversals.some((t) => t.includes(stem(what)))) continue;
      const cash = CASH_LIKE.test(what);
      out.push(
        makeFinding(ctx, {
          checkId: "PAY-05",
          pack: packOf(ctx, (code.files.get(h.file)?.getFullText() ?? "") + h.file),
          tracks: ["TT-02"],
          file: h.file,
          line: grant.line,
          anchor: `${h.method}:grant`,
          title: c.says(what.replace(/_/g, " ")),
          explanation: c.explain(PAY_TEXT.pay05(h.file, what, regions.length > 0)),
          evidence: grant.node.getText().split("\n").join(" ").slice(0, 160),
          exposure: "authenticated",
          touches: ["payments"],
          ...(cash ? { severity: "high" as const, severityReason: PAY_TEXT.cashLike } : {}),
        }),
      );
    }
    return out;
  },
};

export const PAY_CHECKS = [pay01, pay02, pay03, pay04, pay05];
