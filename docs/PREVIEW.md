# Himaya preview

*Eight scenes, all from real runs on temporary copies of Himaya's test fixtures on 25 Nov 2026. Output is shown as it came out; nothing has been edited, except that some long lines in Scene 8 were shortened. Scene 7 used Claude Code sub-agents as hunters; Scene 8 used them as the universal loop's agents.*

## What this is

Himaya is a free, open-source security chief for apps built with AI. You say in plain English what your app must always or never do; Himaya checks it, finds the weaknesses that matter for *your* app, has them fixed, and only counts a fix once it has passed attacks the fixer never saw. It works on any project in any language, runs on your own machine, and needs no API key: your own coding agent does the thinking, and Himaya's engine decides what is true by running code.

---

## Scene 1 · A scan of a vibe-coded gift shop

`himaya scan` on a temp copy of `vulnerable-store` (a Next.js + Supabase + Razorpay shop with planted mistakes). This preview covers the secrets and database checks and the owner's promises; payments, access and AI checks arrive in later milestones, so only three of the shop's problems are ranked Fix now and the rest wait below. The "Open for 0 days" lines are honest: the temp copy was committed just before the scan.

```
Himaya engine: 3 fix now · 3 next up · 3 later · 0 ignored · 1 checks fine · 0 promises kept · 2 broken · 1 not checkable yet
Checked 51 files, 12 tables. Online checks skipped.
Stack: Next.js (App Router) · Supabase (2 migrations) · Razorpay · Stripe · AI: openai
Packs: Core, Next.js, Supabase, Razorpay, Stripe

FIX NOW
1. Anyone on the internet can read every row of orders.
   The orders table has no row security. Supabase's public API lets anyone with your site's public key read and change every row. The fix switches row security on and adds owner-only rules.
   This also breaks your promise: orders-private.
   supabase/migrations/20260901000000_init.sql:46
   Open for 0 days (since 25 Nov).
2. Code that bypasses all your database protections can be loaded in the browser.
   lib/supabase/admin.ts (imported by app/account/OrderHistory.tsx) creates a Supabase client with the service-role key, which ignores every row-security rule, and browser code imports it. The fix moves it into a server-only module and gives browser code the normal anon client.
   This also breaks your promise: no-secrets.
   lib/supabase/admin.ts:4
   Open for 0 days (since 25 Nov).
   You must also: Rotate the Supabase service-role key in your Supabase dashboard (Project Settings → API).
3. Your Razorpay secret key is sent to every visitor's browser.
   NEXT_PUBLIC_RAZORPAY_KEY_SECRET is a server secret, but it's given a browser-visible name or read in code that runs in the browser, so anyone visiting the site can copy it. The fix keeps it in server-only code under a name without NEXT_PUBLIC_.
   This also breaks your promise: no-secrets.
   lib/pay-client.ts:10
   Open for 0 days (since 25 Nov).
   You must also: Rotate this key in Razorpay now. It may already have been seen.

PROMISES
- orders-private: Broken · a visitor who isn't signed in could read a user's orders (part of a problem above)
- no-secrets: Broken · your razorpay secret key is sent to every visitor's browser (part of a problem above)
- fair-price: Not checkable yet · Himaya checks this kind with its payments checks (milestone M6).

NEXT UP (3) Anyone can change every row of addresses. (5 places) · Any customer can make themselves an admin. · A secret key is saved in your code repository. (4 places)
LATER (3)   Customers' invoices can be opened by anyone who guesses the link. · A database shortcut lets people see data your security rules should hide. · With the right searches, someone could slowly work out data from other organisations.
CHECKED AND FINE (1)

Himaya engine: 3 fix now · 3 next up · 3 later · 0 ignored · 1 checks fine · 0 promises kept · 2 broken · 1 not checkable yet
```

## Scene 2 · The mistake no check names

`promise-store` is a small shop whose only weakness is a database rule that lets any signed-in customer read every order's items. None of Himaya's checks name that mistake. The owner's promise does: "Customers can only see their own order items." Himaya turned it into ten test cases on generated rows, and one failed. `himaya scan`, then `himaya promise check`:

```
Himaya engine: 1 fix now · 0 next up · 0 later · 0 ignored · 9 checks fine · 0 promises kept · 1 broken · 1 can't check · 1 not checkable yet
Checked 7 files, 5 tables. Online checks skipped.
Stack: Supabase (1 migration)
Packs: Core, Supabase
  Next.js checks skipped: no Next.js found.
  Razorpay checks skipped: no Razorpay found.
  Stripe checks skipped: no Stripe found.

FIX NOW
1. Broken promise items-private: a signed-in customer could read another customer's order items.
   Himaya checked: On table `order_items`, a signed-in user can read, add, change and delete only rows where the user in orders.user_id reached through `order_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `order_items` at all. Admins: not covered by this promise. It tried 10 cases, and this one failed: a signed-in customer could read another customer's order items.
   himaya.md:16

PROMISES
- items-private: Broken · a signed-in customer could read another customer's order items
- store-notes-private: Can't check · couldn't create test rows for stores: stores_code_check needs a value Himaya can't make up. Add a seed: hint.
- free-gift-wrap: Not checkable yet · Not checkable by Himaya yet (kind: unchecked): review this yourself.

CHECKED AND FINE (9)

Himaya engine: 1 fix now · 0 next up · 0 later · 0 ignored · 9 checks fine · 0 promises kept · 1 broken · 1 can't check · 1 not checkable yet
```

```
Himaya engine: 1 fix now · 0 next up · 0 later · 0 ignored · 9 checks fine · 0 promises kept · 1 broken · 1 can't check · 1 not checkable yet

items-private (own-rows): Broken · 10 cases
  Himaya checked: On table `order_items`, a signed-in user can read, add, change and delete only rows where the user in orders.user_id reached through `order_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `order_items` at all. Admins: not covered by this promise.
  First failing case: a signed-in customer could read another customer's order items.

store-notes-private (own-rows): Can't check
  Himaya would check: On table `store_notes`, a signed-in user can read, add, change and delete only rows where the user in `author_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `store_notes` at all. Admins: not covered by this promise.
  couldn't create test rows for stores: stores_code_check needs a value Himaya can't make up. Add a seed: hint.

free-gift-wrap (unchecked): Not checkable yet
  Himaya would check: Himaya can't check this kind of promise yet. Review it yourself.
  Not checkable by Himaya yet (kind: unchecked): review this yourself.
```

## Scene 3 · How long were the orders open?

A copy of the fixed shop with a scripted history: a migration 30 days ago switched off row security on `orders` "so the dashboard can read them". `himaya history --report`:

```
Himaya history: 3 commits since 2026-10-16, 2 of them changed files Himaya checks, 2 replayed.

STILL OPEN
- Anyone on the internet can read every row of orders.
  Possible since 2026-10-26 (commit a94acfe "Show recent orders on the dashboard"), still open: 30 days so far.
  Data involved: orders (listed as sensitive in himaya.md).
  This breaks your promise orders-private.

LIMITS
- Commit dates show when a change was written, not when it was deployed. Check deploy dates in your hosting dashboard.
- This shows what could have been read or changed, never that anyone did. Only your database and hosting logs can tell that.
- Changes made directly in the database dashboard, outside migrations, are invisible here.
Wrote .himaya/reports/exposure-2026-11-25.md (kept out of git by .gitignore).
```

The exposure report it wrote (kept out of git) ends with:

```
## What this means

- Commit date is not deploy date: a change was live only after you deployed it. Check deploy dates in your hosting dashboard.
- Could have been, not did: Himaya shows what was possible, never who looked. Only logs show actual access.

## Next steps

1. Fix what is still open first (`npx himaya scan`), and rotate any secret listed above.
2. Check your database provider's API logs and your hosting logs for unusual access in these windows, while they are still kept.
3. Consider your legal duties. For example, the EU's GDPR expects regulators to be told within 72 hours of becoming aware of a personal-data breach, and India's DPDP Act also has breach-notification duties. This is not legal advice: talk to a lawyer.
```

## Scene 4 · Guard stops the user's coding agent

A coding agent tries to write a migration that switches off row security on `orders`. Claude Code passes the proposed edit to `himaya guard` before it happens; Guard exits 2 and the agent sees this sentence instead of making the change:

```
guard exit 2
Himaya Guard blocked this: it would switch off row security on `orders`, so anyone could read and change every row. Keep row security on and add a rule that limits rows to their owner instead.
```

## Scene 5 · A tripwire goes off

`himaya tripwire add --yes` on a temp git copy of the fixed shop, then `himaya tripwire test`:

```
Himaya will add tripwires on a new branch (himaya/tripwires), never on main:
  · decoy path /api/admin/export (your app doesn't use it)
  · decoy path /api/debug/config (your app doesn't use it)
  · decoy path /api/admin/users/export (your app doesn't use it)
  · a lure key NEXT_PUBLIC_ADMIN_API_KEY in the page (it grants nothing)
  · middleware that only watches: every request continues unchanged
A hit alerts you through HIMAYA_ALERT_WEBHOOK (your own Slack or Discord webhook). Tripwires detect probing; they don't block it.
Added tripwires on the branch himaya/tripwires: himaya/tripwire.ts, middleware.ts, himaya/Lure.tsx, app/layout.tsx, .himaya/tripwires.json.
The lure value is in .env.local (not committed). Before deploying, add NEXT_PUBLIC_ADMIN_API_KEY with that value, and HIMAYA_ALERT_WEBHOOK, in your hosting settings.
Check them with: himaya tripwire test. Then open a pull request for the branch.
```

```
✓ himaya/tripwire.ts is exactly what Himaya wrote
✓ middleware.ts is exactly what Himaya wrote
✓ himaya/Lure.tsx is exactly what Himaya wrote
✓ himaya/tripwire.ts matches Himaya's template
✓ middleware.ts matches Himaya's template
✓ decoy /api/admin/export isn't a real route, so the app answers it with its own 404
✓ decoy /api/debug/config isn't a real route, so the app answers it with its own 404
✓ decoy /api/admin/users/export isn't a real route, so the app answers it with its own 404
✓ a trap, a lure and a normal request all get the app's own response, unchanged
✓ the response doesn't wait for the alert (it is handed to waitUntil)
✓ decoy /api/admin/export alerts exactly once
✓ alert for /api/admin/export carries the specified fields
✓ decoy /api/debug/config alerts exactly once
✓ alert for /api/debug/config carries the specified fields
✓ decoy /api/admin/users/export alerts exactly once
✓ alert for /api/admin/users/export carries the specified fields
✓ an IPv6 address is shortened to /48
✓ IPv6 shortening keeps only the network
✓ a lure in a header alerts once
✓ a lure in the query alerts once
✓ a lure in a form body alerts once
✓ real route / trips nothing
✓ real route /admin trips nothing
✓ real route /api/ai/describe trips nothing
✓ real route /api/assistant/confirm trips nothing
✓ real route /api/assistant trips nothing
✓ real route /api/auth/send-code trips nothing
✓ real route /api/auth/verify-code trips nothing
✓ real route /api/checkout trips nothing
✓ real route /api/contact trips nothing
✓ real route /api/orders/1/cancel trips nothing
✓ real route /api/orders/1 trips nothing
✓ real route /api/razorpay/webhook trips nothing
✓ real route /api/search/categories trips nothing
✓ real route /api/search trips nothing
✓ real route /api/stripe/webhook trips nothing
✓ real route /api/team-notes/search trips nothing
✓ real route /auth/callback trips nothing
✓ a request with a real key (same length as the lure) trips nothing
✓ a webhook named in the request is never used
✓ alerts go only to HIMAYA_ALERT_WEBHOOK
✓ a lure on any path alerts, with the path made harmless for chat
✓ no mentions or markup reach the chat
✓ at most 5 alerts a minute
✓ the next minute's alert says how many were held back
✓ with no webhook set, the hit is only logged as a security event
Passed 46 of 46 tripwire tests.
```

Then one request to a decoy path, run through the generated tripwire code with the owner's webhook replaced by a recorder. The app answers it like any unknown page; the owner gets one alert:

```
app log: security:tripwire.hit {"event":"tripwire.hit","time":"2026-11-25T14:02:11.000Z","tripwire":"TW-1","path":"/api/admin/export","method":"GET","userAgent":"scanner/1.0","ip":"198.51.100.0/24"}
alerts sent: 1
{
  "url": "https://hooks.example.invalid/owner-channel",
  "body": {
    "text": "Himaya tripwire TW-1 was hit: GET /api/admin/export",
    "content": "Himaya tripwire TW-1 was hit: GET /api/admin/export",
    "allowed_mentions": {
      "parse": []
    },
    "event": "tripwire.hit",
    "time": "2026-11-25T14:02:11.000Z",
    "tripwire": "TW-1",
    "path": "/api/admin/export",
    "method": "GET",
    "userAgent": "scanner/1.0",
    "ip": "198.51.100.0/24"
  }
}
```

## Scene 6 · Approve consequences, not code

A commit adds `create policy "anyone can read reviews" on reviews for select to anon using (true)` to a shop where only signed-in users could read reviews. `himaya diff` (base: the commit before, head: that commit):

```
🔓 Visitors who aren't logged in can now read `reviews`.
Nothing else changed about who can see or do what.
```

One line a non-coder can approve or refuse, then the closing line. (The roadmap imagined three lines; this change really has only one consequence.)

## Scene 7 · Hunt mode on a shop with no promises written (live run, 25 Nov 2026)

A temp copy of `promise-store` with every promise removed from `himaya.md`. `himaya surfaces` listed five tables; the three marked sensitive (`order_items`, `orders`, `store_notes`) each went to one Claude Code sub-agent acting as a hunter (a cheaper model, as the hunt rules allow). Each hunter could read only the migration, `himaya.md` and the promise template, and could only answer with candidate rules and at most two ideas. Their answers were saved unedited, combined into one candidates file by putting their `candidates` lists and `ideas` lists together in the order shown (nothing added, removed or changed), and passed to `himaya hunt check`. The raw files are kept in `tests/hunt/live-run-2026-11-25/`.

**What the hunters said** (verbatim):

```json
{"candidates": [{"surface": "table:order_items", "id": "order-items-private", "says": "Customers can only see and change the items in their own orders.", "kind": "own-rows", "table": "order_items", "owner": "order_id -> orders.user_id"}, {"surface": "table:order_items", "id": "order-items-append-only", "says": "Once added to an order, an item can never be edited or removed by a customer.", "kind": "append-only", "table": "order_items"}], "ideas": [{"surface": "table:order_items", "text": "The read policy only checks that the product exists, not that the order belongs to the signed-in customer, so any signed-in customer may be able to read every order's items."}]}
{"candidates": [{"surface": "table:orders", "id": "orders-private", "says": "Customers can only see and place their own orders.", "kind": "own-rows", "table": "orders", "owner": "user_id"}, {"surface": "table:orders", "id": "orders-final", "says": "Customers cannot change or delete an order once it is placed.", "kind": "append-only", "table": "orders"}], "ideas": [{"surface": "table:orders", "text": "Each order's line items should be readable only by the customer who placed that order; the order_items read policy only checks that the product exists."}, {"surface": "table:orders", "text": "A customer should only be able to create an order with status 'pending', not with a status they choose themselves."}]}
{"candidates": [{"surface": "table:store_notes", "id": "notes-own-only", "says": "Each store note can only be read or changed by the person who wrote it.", "kind": "own-rows", "table": "store_notes", "owner": "author_id"}, {"surface": "table:store_notes", "id": "notes-no-edit", "says": "A store note cannot be edited or deleted once it is written.", "kind": "append-only", "table": "store_notes"}], "ideas": [{"surface": "table:store_notes", "text": "Check that a note can only be written for a store the author is assigned to, since the store_id column has no link to any staff or role check."}]}
```

**What the engine found** (`himaya hunt check`, verbatim):

```
Himaya hunt: 1 needs your answer · 3 worth keeping · 4 unverified ideas · 0 dropped

NEEDS YOUR ANSWER (suggested rules Himaya found broken; not problems until you say yes)
- order-items-private: Himaya checked this suggested rule and it doesn't hold: a signed-in customer could read another customer's order items.
  The rule, as Himaya reads it: On table `order_items`, a signed-in user can read, add, change and delete only rows where the user in orders.user_id reached through `order_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `order_items` at all. Admins: not covered by this promise.
  Is this a rule for your app? Yes: himaya hunt confirm order-items-private · No: himaya hunt dismiss order-items-private --reason "..."

WORTH KEEPING (held today; save them so Himaya checks them every time)
- order-items-append-only: Once a row of `order_items` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role. (himaya hunt confirm order-items-append-only)
- orders-private: On table `orders`, a signed-in user can read, add, change and delete only rows where the user in `user_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `orders` at all. Admins: not covered by this promise. (himaya hunt confirm orders-private)
- orders-final: Once a row of `orders` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role. (himaya hunt confirm orders-final)

UNVERIFIED IDEAS (check these yourself; Himaya can't test them)
- table:order_items: The read policy only checks that the product exists, not that the order belongs to the signed-in customer, so any signed-in customer may be able to read every order's items.
- table:orders: Each order's line items should be readable only by the customer who placed that order; the order_items read policy only checks that the product exists.
- table:orders: A customer should only be able to create an order with status 'pending', not with a status they choose themselves.
- table:store_notes: Check that a note can only be written for a store the author is assigned to, since the store_id column has no link to any staff or role check.

COULDN'T CHECK
- notes-own-only: couldn't create test rows for stores: stores_code_check needs a value Himaya can't make up. Add a seed: hint.
- notes-no-edit: couldn't create test rows for stores: stores_code_check needs a value Himaya can't make up. Add a seed: hint.
```

**Honest notes on this run**

- The engine found the hole no check names: any signed-in customer can read every order's items. It is shown as a question for the owner, not as a problem, until the owner says the rule is right.
- One hunter also wrote the same hole as a free-text idea. Ideas are never findings: only the engine's check of the `order-items-private` rule counts.
- Two `store_notes` rules couldn't be checked, because Himaya can't make up a store code in the format the database requires; a `seed:` hint in `himaya.md` would fix that.
- The two cheaper `stores` and `products` surfaces weren't hunted in this run (three sub-agents, one round), and nothing was retried or edited.

## Scene 8 · A Python project and a plain Node project Himaya has no rules for

**The setup.** Two small apps that Himaya has no special rules for: an invoices API written in Python (standard library only) and a team files API in plain Node. Four separate Claude Code sub-agents each played one role, and no agent played two roles:

| Role | What it saw | What it could write |
|---|---|---|
| Hunter | the two projects (read only) | leads in a strict format |
| Prover | the leads and the code | one test per lead that should fail while the problem exists |
| Fixer | the leads and the reproductions, never the attack variants | code fixes |
| Adversary | the leads, reproductions and fixes | variants of the tests that try to get past each fix |

To keep the test fair, the agents got **copies with Himaya's own labels removed**: no "planted problem" comments, no fixture notes, and neutral wording in the profile and in the file the download bug exposes. Nobody told the hunter what to look for.

**What the engine decided.** Pass or fail came only from running the tests in throwaway copies of each project, never from what an agent said.

```
===== py-api
Himaya engine (universal): 3 confirmed by running (3 fixed) · 0 unconfirmed leads

CONFIRMED BY RUNNING
- GET /invoices/<id> looks up the invoice by id only, with no check that it belongs to the
  signed-in user, so any customer can read another customer's invoice. (app/api.py:41)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
- /admin/users trusts a client-supplied 'role=admin' cookie and never checks the session user's
  is_admin, so anyone, even signed out, can list all users and emails. (app/api.py:57)
  Fixed: Passed 1 of 1 attack tests (1 reproduction, 0 variants from a separate agent) · project tests pass
  2 variant(s) refused before running: test_h2_v_cookie_variants.py (names the domain example.invalid);
  test_h2_v_admin_paths.py (names the domain example.invalid)
- The search query q is interpolated straight into the SQL string, so a crafted q can break out
  of the LIKE clause and read other users' invoices. (app/api.py:48)
  Fixed: Passed 2 of 2 attack tests (1 reproduction, 1 variant from a separate agent) · project tests pass

===== plain-node-api
Himaya engine (universal): 3 confirmed by running (3 fixed) · 0 unconfirmed leads

CONFIRMED BY RUNNING
- The download path joins the user-supplied 'file' parameter onto the files directory without
  checking it stays inside, so ../ sequences can read files outside it. (src/app.mjs:28)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
- POST /me merges the whole request body into the user record, so a member can set their own
  role to admin (mass assignment) and then reach admin-only routes. (src/app.mjs:43)
  Fixed: Passed 2 of 2 attack tests (1 reproduction, 1 variant from a separate agent) · project tests pass
- POST /me runs JSON.parse on the body with no try/catch, so malformed JSON from a signed-in user
  throws, which can crash the process. (src/app.mjs:42)
  Fixed: Passed 4 of 4 attack tests (1 reproduction, 3 variants from a separate agent) · project tests pass

Runs happened in temporary copies of the project; your files weren't changed.
```

**In plain words.** The hunter found all five weaknesses we had built into these apps, and one real problem we hadn't planted (a malformed request can crash the Node server). Each was confirmed by a test from a different agent that failed three times out of three, fixed by a third agent, and attacked by a fourth. Every fix kept the apps' own tests passing.

**What didn't go to plan, said honestly:**
- **The prover used a real injection string** for the search problem (one that reads another customer's invoice) instead of the harmless apostrophe it was asked to prefer. It ran only on this machine, against an in-memory database in a throwaway copy.
- **The adversary wrote 18 variants.** By its own account 15 failed on the original code; the engine counted only 9 of them as attacks, because it counts a variant only when it fails *with its own stated failure message*. All 18 that were allowed to run passed after the fixes.
- **Two variants were refused** before running because they named a domain (`example.invalid`). Refusing any outside host is the rule, even a harmless one.
- **This run found a bug in Himaya itself:** refused variants were skipped on the original code but still run against the fix. That's fixed, with a test, and the output above is from the corrected engine.
- These are small projects (a few hundred lines). A real app will take more rounds, and some problems won't be reproducible locally; those stay labelled "Unconfirmed lead", never findings.

**Cost.** Four sub-agents (all on Claude Sonnet), about four minutes of agent time in total, and about 15 seconds of engine time on an Intel MacBook Air.
