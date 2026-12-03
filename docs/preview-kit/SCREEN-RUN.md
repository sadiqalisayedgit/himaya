# Screen run: the demo app, start to finish (v0.1.0)

Recorded on 3 December 2026 on an Intel MacBook Air, with the built `himaya` 0.1.0 (steps 1 to 5 with
the earlier build labelled 0.1.0-preview; step 6 was recorded again with 0.1.0, the same way), on a
temporary copy of `fixtures/vulnerable-store`: a made-up gift shop (Next.js, Supabase, Razorpay,
Stripe, an AI assistant) built with weaknesses on purpose and never deployed. Its keys are fake.
The copy was deleted afterwards. Every block below is the command's real output, unedited, except that
step 5 shows only the summary and the promises, and `himaya` is shown instead of the path to the
built file.

This is the raw material for the 60-second video ([VIDEO-SCRIPT.md](VIDEO-SCRIPT.md)).

## 1. Scan (about 5 seconds)

```console
$ npx himaya scan
Himaya engine: 3 fix now · 3 need your answer · 5 worth a look · 25 later · 0 ignored · 7 checks fine · 0 promises kept · 3 broken
Checked 46 files, 12 tables. Online checks skipped.
Stack: Next.js (App Router) · Supabase (2 migrations) · Razorpay · Stripe · AI: openai
Packs: Core, Next.js, Supabase, Razorpay, Stripe
  Vite checks skipped: no Vite app found (or it's a Next.js app).

FIX NOW (found by the engine)
(3 more below under Later)
1. Anyone on the internet can read every row of orders.
   The orders table has no row security. Supabase's public API lets anyone with your site's public key read and change every row. The fix switches row security on and adds owner-only rules.
   This also breaks your promise: orders-private.
   supabase/migrations/20260901000000_init.sql:46
   Open for 0 days (since 3 Dec).
2. Code that bypasses all your database protections can be loaded in the browser.
   lib/supabase/admin.ts (imported by app/account/OrderHistory.tsx) creates a Supabase client with the service-role key, which ignores every row-security rule, and browser code imports it. The fix moves it into a server-only module and gives browser code the normal anon client.
   This also breaks your promise: no-secrets.
   lib/supabase/admin.ts:4
   Open for 0 days (since 3 Dec).
   You must also: Rotate the Supabase service-role key in your Supabase dashboard (Project Settings → API).
3. A buyer can change the price before paying.
   app/api/checkout/route.ts sends `amount` from the request to the payment provider, so a buyer can edit the request and pay a tiny amount for anything. The fix recomputes the total on the server from product IDs and quantities, and ignores amounts sent by the browser.
   This also breaks your promise: fair-price.
   app/api/checkout/route.ts:9

NEEDS YOUR ANSWER
Himaya read these rules from the database it built from your migrations. Whether they're intended is yours to say. Your answer is kept in himaya.md and every scan holds this rule to it; if the rule changes, you're asked again.
(1 more below under Later)
1. Anyone can change every row of addresses, including `phone`. Is that intended?
   (5 places; the first is shown)
   The rule "addresses: anyone can update" on addresses allows every row (using (true)). The fix limits the rule to the row's owner, names who it applies to, and checks the new row on every change.
   supabase/migrations/20260901000000_init.sql:83
   Not intended: himaya answer DATA-02:df0ac7ca28 no · Intended: himaya answer DATA-02:df0ac7ca28 yes --reason "why"
2. Any customer can make themselves an admin. Is that intended?
   Users can update their own profiles row, and nothing stops them changing is_admin, credits, loyalty_points. The fix lets people change only their safe columns (like their display name); role, plan and balance changes go through server code.
   supabase/migrations/20260901000000_init.sql:17
   Not intended: himaya answer DATA-04:617ada012c no · Intended: himaya answer DATA-04:617ada012c yes --reason "why"
3. Customers' invoices can be opened by anyone who guesses the link. Is that intended?
   The storage bucket "invoices" is public, and its name suggests private files. The fix makes it private, adds owner-only storage rules and switches the app to signed links.
   supabase/migrations/20260915000000_functions_and_storage.sql:25
   Not intended: himaya answer DATA-03:ad1459e7e1 no · Intended: himaya answer DATA-03:ad1459e7e1 yes --reason "why"

WORTH A LOOK (top 5 by risk)
Uncertain: when measured on public apps built with AI builders, a little under half of these turned out to be real (docs/PRECISION.md has the counts). Check each one; the riskiest come first.
(8 more below under Later)
1. Anyone can tell your shop an order was paid when it wasn't. (app/api/stripe/webhook/route.ts:5)
   Why it isn't Fix now: Himaya followed the code, but a check written in a form it doesn't know yet could be there.
2. Your AI assistant reads things strangers write, can see private data, and can act on its own. A planted message could make it leak data or send money. (app/api/assistant/route.ts:9)
   Why it isn't Fix now: Himaya followed the code, but a check written in a form it doesn't know yet could be there.
3. Text typed by a visitor can reach your database query directly. (app/api/search/route.ts:8)
   Why it isn't Fix now: Himaya followed the code, but a check written in a form it doesn't know yet could be there.
4. A normal customer can use your admin functions if they know the address. (2 places) (app/admin/actions.ts:7)
   Why it isn't Fix now: Himaya followed the code, but a check written in a form it doesn't know yet could be there.
5. Someone could talk your AI assistant into changing someone else's order. (2 places) (lib/assistant/tools.ts:54)
   Why it isn't Fix now: Himaya followed the code, but a check written in a form it doesn't know yet could be there.

LATER (25)   Your Razorpay secret key is sent to every visitor's browser. · The package himaya-fixture-known-bad may be fake or AI-invented. · You're using a version of next with a publicly known security hole. · Changing the number in the address bar shows another customer's order. · Anyone can use your AI feature as much as they like, and you pay for it. · An order can be marked paid after paying less than its price. · Anyone can change orders without logging in. · Login codes or links can be guessed. · A database shortcut lets people see data your security rules should hide. · The package axois may be fake or AI-invented. · Hidden instructions for AI tools are planted in your project. · Text written by your AI goes straight into your web page. A tricked AI could break things. · Your login page can be used to send people to a fake website. · If the payment provider retries a message, the order may be processed twice. · Someone can send thousands of login codes automatically. (4 places) · A customer can get a full refund and keep the loyalty points. · Each install can pull different library versions, including a poisoned one. · Your site is missing standard browser protections. · Your server accepts whatever data it's sent without checking it. (6 places) · When a security fix comes out for a library you use, nothing tells you. Attackers now act within hours. · Passwords, tokens or customer details are being written to your logs. · If someone hammers your login or admin pages, nothing records it. (6 places) · Your app's original source code can be downloaded by visitors. · Error messages reveal how your app works inside. · With the right searches, someone could slowly work out data from other organisations.

PROMISES
- orders-private: Broken · a visitor who isn't signed in could read a user's orders (part of a problem above)
- no-secrets: Broken · your razorpay secret key is sent to every visitor's browser (part of a problem above)
- fair-price: Broken · a buyer could change the amount /api/checkout charges (app/api/checkout/route.ts:9) (part of a problem above)

CHECKED AND FINE (7)

YOU NEED TO CHECK THIS YOURSELF (Claude Code)
- Permissions: check the allow rules in your Claude Code settings. Broad rules let the agent run commands without asking.
- Skipping permissions: don't run Claude Code with permission checks switched off on a machine that holds real keys or customer data.
- MCP servers and hooks: check which tools are connected and which commands hooks run, especially in projects you didn't write.
These are reminders, not findings: Himaya can't see your Claude Code settings. Last reviewed 2026-11-30.

Himaya engine: 3 fix now · 3 need your answer · 5 worth a look · 25 later · 0 ignored · 7 checks fine · 0 promises kept · 3 broken
```

Three Fix now items, three questions only the owner can answer, five worth a look. Everything else
waits under Later, so the first screen stays short.

## 2. Ask for the plan for the first item

```console
$ npx himaya fix DATA-01 --plan
FIX PLAN · DATA-01 · Table without row security

1. Turn on row security for the table in a new migration.
2. Add rules so each customer reads, adds, changes and deletes only their own rows (owner column = the signed-in user).
3. Tables the profile lists as public get a read-for-everyone rule instead; writes stay with the server.

Covers 1 finding (every place this check fires, so no related path stays open):
- DATA-01:c164aeee66 at supabase/migrations/20260901000000_init.sql:46

Proof written to tests/himaya/DATA-01.test.ts (its hash is in .himaya/proofs.json). Commit it with the fix, unchanged.
Attack tests that must be blocked after the fix:
- another signed-in customer could read a customer's orders
- a visitor who isn't signed in could read a customer's orders
- another signed-in customer could change a customer's orders
- another signed-in customer could delete a customer's orders
- a visitor who isn't signed in could change a customer's orders
Legitimate use that must still work:
- a customer can read their own orders
- a customer can change their own orders
verify also runs up to 3 held-out variants, picked at random from 4 more the engine keeps back.

Make the fix on a himaya/ branch, then run `himaya verify DATA-01`. `himaya fix DATA-01 --patch` writes Himaya's own fix as a patch file when it has one.
```

The attack tests come from the engine, not from an AI, and are written before any fix exists.

## 3. Get Himaya's own fix as a patch, and apply it on a branch

```console
$ npx himaya fix DATA-01 --patch
Patch written to .himaya/patches/DATA-01.patch. Review it, apply it on a himaya/ branch with `git apply .himaya/patches/DATA-01.patch`, then run verify. Himaya never edits your code itself.
$ git switch -c himaya/fix-orders
$ git apply .himaya/patches/DATA-01.patch
$ git add -A
$ git commit -m "Turn on row security for orders"
```

The patch adds one new migration and changes nothing else:

```diff
diff --git a/supabase/migrations/20260915000001_himaya_rls.sql b/supabase/migrations/20260915000001_himaya_rls.sql
new file mode 100644
--- /dev/null
+++ b/supabase/migrations/20260915000001_himaya_rls.sql
@@ -0,0 +1,7 @@
+-- Himaya fix for DATA-01 (docs: Himaya CHECKS.md). Review before merging; Himaya never applies it itself.
+
+alter table public."orders" enable row level security;
+create policy "orders: owner reads" on public."orders" for select to authenticated using ("user_id" = (select auth.uid()));
+create policy "orders: owner adds" on public."orders" for insert to authenticated with check ("user_id" = (select auth.uid()));
+create policy "orders: owner changes" on public."orders" for update to authenticated using ("user_id" = (select auth.uid())) with check ("user_id" = (select auth.uid()));
+create policy "orders: owner deletes" on public."orders" for delete to authenticated using ("user_id" = (select auth.uid()));
```

## 4. Verify (4 seconds)

```console
$ npx himaya verify DATA-01
✓ another signed-in customer could read a customer's orders
✓ a visitor who isn't signed in could read a customer's orders
✓ another signed-in customer could change a customer's orders
✓ another signed-in customer could delete a customer's orders
✓ a visitor who isn't signed in could change a customer's orders
✓ a customer could hand their orders row to another customer (held-out)
✓ another signed-in customer could add orders rows owned by someone else (held-out)
✓ a visitor who isn't signed in could delete a customer's orders (held-out)
✓ a customer can read their own orders (legitimate use)
✓ a customer can change their own orders (legitimate use)

Passed 8 of 8 attack tests (5 core, 3 held-out) · 2 of 2 legitimate-use checks passed · 0 related paths still open
verify: passed.
```

## 5. Scan again

```console
$ npx himaya scan
Himaya engine: 3 fix now · 3 need your answer · 5 worth a look · 24 later · 0 ignored · 8 checks fine · 1 promise kept · 2 broken
Checked 50 files, 12 tables. Online checks skipped.
Stack: Next.js (App Router) · Supabase (3 migrations) · Razorpay · Stripe · AI: openai
...
PROMISES
- orders-private: Kept · 10 cases
- no-secrets: Broken · your razorpay secret key is sent to every visitor's browser (part of a problem above)
- fair-price: Broken · a buyer could change the amount /api/checkout charges (app/api/checkout/route.ts:9) (part of a problem above)

CHECKED AND FINE (8)
```

The orders table is off the list and the `orders-private` promise now holds. The next item moves
up to Fix now.

## 6. The feedback sheet

```console
$ npx himaya feedback
# Himaya feedback sheet

Nothing has been sent anywhere. This sheet stays on your machine until you copy from it.
It holds counts and check names only: no code, no file names, no lines from your project.
Share only what you choose, through one of these forms. GitHub issues are public and show your
GitHub username: if an item is real, fix it before you post.
- Your whole scan (best: every item counts): https://github.com/sadiqalisayedgit/himaya/issues/new?template=whole-scan.yml
- A Fix now item, real or false: https://github.com/sadiqalisayedgit/himaya/issues/new?template=fix-now.yml
- A question, useful or pointless: https://github.com/sadiqalisayedgit/himaya/issues/new?template=question.yml
- A problem Himaya missed: https://github.com/sadiqalisayedgit/himaya/issues/new?template=missed-problem.yml

Himaya 0.1.0 · scan finished · 6 s
Counts: 3 fix now · 3 need your answer · 5 worth a look · 24 later

## Fix now (for each: real, false or not sure)
FN1 · SEC-03 · Admin database client reachable from browser code
    Real, false or not sure: ___   Would you have fixed this? ___   Comment: ___
FN2 · PAY-01 · Price trusted from the browser
    Real, false or not sure: ___   Would you have fixed this? ___   Comment: ___
FN3 · SEC-01 · Server secret exposed to the browser
    Real, false or not sure: ___   Would you have fixed this? ___   Comment: ___

## Needs your answer (for each: useful or pointless)
Q1 · DATA-02 · Policy that lets the wrong people in
    Useful or pointless: ___   Intended? ___   Would you have fixed this? ___   Comment: ___
Q2 · DATA-04 · Users can change their own role, plan or credits
    Useful or pointless: ___   Intended? ___   Would you have fixed this? ___   Comment: ___
Q3 · DATA-03 · Private files in a public storage bucket
    Useful or pointless: ___   Intended? ___   Would you have fixed this? ___   Comment: ___

## Worth a look (optional, not marked)
5 shown. How many were worth your time? ___   Would you have fixed any? ___

## Missed problems (optional)
Anything you know is wrong in your app that Himaya didn't show? Describe the kind of problem, not the code: ___

May we include your answers in the anonymous totals in docs/PRECISION.md? Yes / No: ___
```

Counts and check names only. Nothing from the app, and nothing is sent.
