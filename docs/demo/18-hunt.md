This scenario was run live on 1 December 2026 with AI sub-agents, not scripted. The raw records are in [`docs/demo/18-hunt/`](demo/18-hunt/), unedited: each hunter's whole answer, the combined candidates file, and everything `hunt check`, `hunt confirm`, `hunt dismiss` and `promise check` printed.

**Setup.** Temporary copies of `clinic-app` (a clinic) and `vulnerable-store` (a shop), each with every promise removed from `himaya.md` (so the hunters couldn't copy them), planted agent files left out.

**You:** "Hunt for anything that could go wrong in my app."

**Agent:** `npx himaya surfaces --json` lists 10 surfaces in the clinic (tables, the notes and shares routes, the database functions) and 20 in the shop (tables, checkout, the AI assistant's four tools, the AI, login, contact, cancel and webhook routes). I gave each hunter only its surfaces' files, the promise kinds that fit them (`npx himaya promise template`), and the question "What must always be true here that might not be?" (the brief is [`HUNTER-BRIEF.md`](demo/18-hunt/HUNTER-BRIEF.md)). Their answers were combined, as written, into one candidates file per app.

**Cost of the run, recorded honestly:** 6 hunter sub-agents (2 for the clinic, 4 for the shop, 5 surfaces each), one round each, Claude Sonnet, about 408,000 tokens in all; five finished in 18–23 seconds and one took 3 minutes 24 seconds. The engine's checks took under a minute per app on this laptop. Hunt mode stops after two rounds that find nothing new; this record is the first round only, because its results were already left with the owner.

### The clinic

19 candidate promises and 10 free-text ideas. What the engine made of them:

```console
$ npx himaya hunt check .himaya/hunt-candidates/batch-1.json
Himaya hunt: 5 need your answer · 6 worth keeping · 10 unverified ideas · 0 dropped

NEEDS YOUR ANSWER (suggested rules Himaya found broken; not problems until you say yes)
- appointments-hidden-reason: Himaya checked this suggested rule and it doesn't hold: an analyst could see appointments' reason.
  The rule, as Himaya reads it: The columns `appointments.reason` can be read only by people with the doctor and patient roles, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.
  Is this a rule for your app? Yes: himaya hunt confirm appointments-hidden-reason · No: himaya hunt dismiss appointments-hidden-reason --reason "..."
- notes-final: Himaya checked this suggested rule and it doesn't hold: the person who wrote a medical note could still change it after it was written.
  The rule, as Himaya reads it: Once a row of `medical_notes` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role.
  Is this a rule for your app? Yes: himaya hunt confirm notes-final · No: himaya hunt dismiss notes-final --reason "..."
- patients-contact-hidden-from-analyst: Himaya checked this suggested rule and it doesn't hold: an analyst could see patients' name.
  The rule, as Himaya reads it: The columns `patients.name`, `patients.phone` and `patients.date_of_birth` can be read only by people with the doctor role, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.
  Is this a rule for your app? Yes: himaya hunt confirm patients-contact-hidden-from-analyst · No: himaya hunt dismiss patients-contact-hidden-from-analyst --reason "..."
- notes-route-doctors: Himaya checked this suggested rule and it doesn't hold: a signed-in user who isn't an admin could call POST /api/notes.
  The rule, as Himaya reads it: Each of `/api/notes` checks on the server that the caller is an admin before reading or changing any data.
  Is this a rule for your app? Yes: himaya hunt confirm notes-route-doctors · No: himaya hunt dismiss notes-route-doctors --reason "..."
- patient-phone-hidden-from-analyst: Himaya checked this suggested rule and it doesn't hold: an analyst could see patients' name.
  The rule, as Himaya reads it: The columns `patients.name` and `patients.phone` can be read only by people with the patient and doctor roles, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.
  Is this a rule for your app? Yes: himaya hunt confirm patient-phone-hidden-from-analyst · No: himaya hunt dismiss patient-phone-hidden-from-analyst --reason "..."

WORTH KEEPING (held today; save them so Himaya checks them every time)
- notes-body-doctors: Only people with the doctor and patient roles can change `medical_notes.body`, directly, on insert, or through a view or function. (himaya hunt confirm notes-body-doctors)
- shares-no-edit-history: Once a row of `record_shares` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role. (himaya hunt confirm shares-no-edit-history)
- note-body-patient-doctor-only: The columns `medical_notes.body` can be read only by people with the patient and doctor roles, directly or through any view or function; every other role and visitors never see their values, even when they can see the row. (himaya hunt confirm note-body-patient-doctor-only)
- note-author-doctors-only: Only people with the doctor role can change `medical_notes.body`, directly, on insert, or through a view or function. (himaya hunt confirm note-author-doctors-only)
- patient-dob-roles: Only people with the patient and doctor roles can change `patients.date_of_birth`, directly, on insert, or through a view or function. (himaya hunt confirm patient-dob-roles)

UNVERIFIED IDEAS (check these yourself; Himaya can't test them)
- table:appointments: Analysts should see only appointment statistics without any patient identity, including through the appointment_stats view.
- table:medical_notes: A doctor should only be able to read or write notes for patients they actually have an appointment with.
- table:medical_notes: A note's author_id should always be a doctor who is the note's doctor_id.
- table:patients: Analysts should not be able to see patient names or phone numbers.
- table:record_shares: A share that has been revoked should stop giving access to the note immediately.
  …and 5 more not shown.

COULDN'T CHECK
- appointments-parties: couldn't create test rows for appointments: appointments_patient_id_fkey needs a value Himaya can't make up. Add a seed: hint.
- notes-parties: couldn't create test rows for medical_notes: medical_notes_patient_id_fkey needs a value Himaya can't make up. Add a seed: hint.
- notes-shared: couldn't create test rows for medical_notes: medical_notes_patient_id_fkey needs a value Himaya can't make up. Add a seed: hint.
- patients-own: a test change to patients failed even for the database owner (duplicate key value violates unique constraint "patients_user_id_key"). Add a seed: hint.
- shares-own: couldn't create test rows for medical_notes: medical_notes_patient_id_fkey needs a value Himaya can't make up. Add a seed: hint.
- doctor-login-link-hidden: couldn't create test rows for doctors: doctors_user_id_fkey needs a value Himaya can't make up. Add a seed: hint.
- doctor-directory-admin-write: A visitor couldn't read doctors, so Himaya can't tell whether the rule works. Check role_membership in himaya.md and the table's grants.
- doctor-user-id-hidden: couldn't create test rows for doctors: doctors_user_id_fkey needs a value Himaya can't make up. Add a seed: hint.
```

**Agent** (asking about each "needs your answer" item, one at a time, with the engine's read-back). In this record the owner's answers come from the clinic's own `himaya.md`, the promises the hunt was hidden from: "Medical notes can never be edited after they're written" and "Analysts never see patients' names or phone numbers" are yes; the admin-only notes route and the date-of-birth rule are no; the appointment-reason rule isn't covered by the owner's promises, so it stays waiting for them.

```console
$ npx himaya hunt confirm notes-final .
Saved notes-final as a promise in himaya.md. Himaya will check: Once a row of `medical_notes` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role.

$ npx himaya hunt confirm patient-phone-hidden-from-analyst .
Saved patient-phone-hidden-from-analyst as a promise in himaya.md. Himaya will check: The columns `patients.name` and `patients.phone` can be read only by people with the patient and doctor roles, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.

$ npx himaya hunt dismiss notes-route-doctors . --reason "Doctors write notes, not admins."
Recorded under hunt_dismissed in himaya.md; notes-route-doctors won't be suggested again.

$ npx himaya hunt dismiss patients-contact-hidden-from-analyst . --reason "Patients can see their own details."
Recorded under hunt_dismissed in himaya.md; patients-contact-hidden-from-analyst won't be suggested again.

$ npx himaya promise check .
Himaya engine: 2 fix now · 0 next up · 0 later · 0 ignored · 37 checks fine · 0 promises kept · 2 broken · hunt: 1 needs your answer
⚠ A promise was added on this branch: notes-final.
⚠ A promise was added on this branch: patient-phone-hidden-from-analyst.

notes-final (append-only): Broken · 12 cases
  Himaya checked: Once a row of `medical_notes` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role.
  First failing case: the person who wrote a medical note could still change it after it was written.

patient-phone-hidden-from-analyst (hidden-columns): Broken · 12 cases
  Himaya checked: The columns `patients.name` and `patients.phone` can be read only by people with the patient and doctor roles, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.
  First failing case: an analyst could see patients' name.
```

### The shop

29 candidate promises and 23 free-text ideas:

```console
$ npx himaya hunt check .himaya/hunt-candidates/batch-1.json
Himaya hunt: 17 need your answer · 7 worth keeping · 20 unverified ideas · 6 dropped

NEEDS YOUR ANSWER (suggested rules Himaya found broken; not problems until you say yes)
- order-items-private: Himaya checked this suggested rule and it doesn't hold: a signed-in customer could read another customer's order items.
  The rule, as Himaya reads it: On table `order_items`, a signed-in user can read, add, change and delete only rows where the user in orders.user_id reached through `order_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `order_items` at all. Admins: not covered by this promise.
  Is this a rule for your app? Yes: himaya hunt confirm order-items-private · No: himaya hunt dismiss order-items-private --reason "..."
- orders-private: Himaya checked this suggested rule and it doesn't hold: a visitor who isn't signed in could read a user's orders.
  The rule, as Himaya reads it: On table `orders`, a signed-in user can read, add, change and delete only rows where the user in `user_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `orders` at all. Admins: not covered by this promise.
  Is this a rule for your app? Yes: himaya hunt confirm orders-private · No: himaya hunt dismiss orders-private --reason "..."
- orders-status-server-only: Himaya checked this suggested rule and it doesn't hold: a user could change their own orders.status.
  The rule, as Himaya reads it: No user, including admins, can set `orders.status` directly, on insert, or through a view or function; only server code changes it.
  Is this a rule for your app? Yes: himaya hunt confirm orders-status-server-only · No: himaya hunt dismiss orders-status-server-only --reason "..."
- orders-total-server-only: Himaya checked this suggested rule and it doesn't hold: a user could change their own orders.total paise.
  The rule, as Himaya reads it: No user, including admins, can set `orders.total_paise` directly, on insert, or through a view or function; only server code changes it.
  Is this a rule for your app? Yes: himaya hunt confirm orders-total-server-only · No: himaya hunt dismiss orders-total-server-only --reason "..."
- orders-payment-ids-hidden: Himaya checked this suggested rule and it doesn't hold: a visitor who isn't signed in could see orders' razorpay payment id.
  The rule, as Himaya reads it: The columns `orders.razorpay_payment_id` and `orders.stripe_session_id` can be read only by people with the admin role, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.
  Is this a rule for your app? Yes: himaya hunt confirm orders-payment-ids-hidden · No: himaya hunt dismiss orders-payment-ids-hidden --reason "..."
- profiles-credits-server-only: Himaya checked this suggested rule and it doesn't hold: a user could change their own profiles.credits.
  The rule, as Himaya reads it: No user, including admins, can set `profiles.credits` directly, on insert, or through a view or function; only server code changes it.
  Is this a rule for your app? Yes: himaya hunt confirm profiles-credits-server-only · No: himaya hunt dismiss profiles-credits-server-only --reason "..."
- profiles-loyalty-server-only: Himaya checked this suggested rule and it doesn't hold: a user could change their own profiles.loyalty points.
  The rule, as Himaya reads it: No user, including admins, can set `profiles.loyalty_points` directly, on insert, or through a view or function; only server code changes it.
  Is this a rule for your app? Yes: himaya hunt confirm profiles-loyalty-server-only · No: himaya hunt dismiss profiles-loyalty-server-only --reason "..."
- profiles-admin-flag-server-only: Himaya checked this suggested rule and it doesn't hold: a user could change their own profiles.is admin.
  The rule, as Himaya reads it: No user, including admins, can set `profiles.is_admin` directly, on insert, or through a view or function; only server code changes it.
  Is this a rule for your app? Yes: himaya hunt confirm profiles-admin-flag-server-only · No: himaya hunt dismiss profiles-admin-flag-server-only --reason "..."
- checkout-server-price: Himaya checked this suggested rule and it doesn't hold: a buyer could change the amount /api/checkout charges (app/api/checkout/route.ts:9).
  The rule, as Himaya reads it: The amount charged by `/api/checkout` is always calculated on the server from the database, never taken from the browser.
  Is this a rule for your app? Yes: himaya hunt confirm checkout-server-price · No: himaya hunt dismiss checkout-server-price --reason "..."
- assistant-refund-asks-first: Himaya checked this suggested rule and it doesn't hold: the AI could refund through the tool refund_order without the user confirming.
  The rule, as Himaya reads it: The AI can't refund until the user confirms with their own click, outside the AI.
  Is this a rule for your app? Yes: himaya hunt confirm assistant-refund-asks-first · No: himaya hunt dismiss assistant-refund-asks-first --reason "..."
- assistant-asks-before-order-change: Himaya checked this suggested rule and it doesn't hold: the AI could update orders through the tool update_order without the user confirming.
  The rule, as Himaya reads it: The AI can't update orders until the user confirms with their own click, outside the AI.
  Is this a rule for your app? Yes: himaya hunt confirm assistant-asks-before-order-change · No: himaya hunt dismiss assistant-asks-before-order-change --reason "..."
- assistant-asks-before-refund: Himaya checked this suggested rule and it doesn't hold: the AI could update orders through the tool update_order without the user confirming.
  The rule, as Himaya reads it: The AI can't refund and update orders until the user confirms with their own click, outside the AI.
  Is this a rule for your app? Yes: himaya hunt confirm assistant-asks-before-refund · No: himaya hunt dismiss assistant-asks-before-refund --reason "..."
- assistant-route-admin-only: Himaya checked this suggested rule and it doesn't hold: a signed-in user who isn't an admin could call POST /api/assistant.
  The rule, as Himaya reads it: Each of `/api/assistant` checks on the server that the caller is an admin before reading or changing any data.
  Is this a rule for your app? Yes: himaya hunt confirm assistant-route-admin-only · No: himaya hunt dismiss assistant-route-admin-only --reason "..."
- send-code-not-public-admin: Himaya checked this suggested rule and it doesn't hold: a signed-in user who isn't an admin could call POST /api/auth/send-code.
  The rule, as Himaya reads it: Each of `/api/auth/send-code` checks on the server that the caller is an admin before reading or changing any data.
  Is this a rule for your app? Yes: himaya hunt confirm send-code-not-public-admin · No: himaya hunt dismiss send-code-not-public-admin --reason "..."
- checkout-fair-price: Himaya checked this suggested rule and it doesn't hold: a buyer could change the amount /api/checkout charges (app/api/checkout/route.ts:9).
  The rule, as Himaya reads it: The amount charged by `/api/checkout` is always calculated on the server from the database, never taken from the browser.
  Is this a rule for your app? Yes: himaya hunt confirm checkout-fair-price · No: himaya hunt dismiss checkout-fair-price --reason "..."
- cancel-admin-only: Himaya checked this suggested rule and it doesn't hold: a signed-in user who isn't an admin could call POST /api/orders/[id]/cancel.
  The rule, as Himaya reads it: Each of `/api/orders/[id]/cancel` checks on the server that the caller is an admin before reading or changing any data.
  Is this a rule for your app? Yes: himaya hunt confirm cancel-admin-only · No: himaya hunt dismiss cancel-admin-only --reason "..."
- stripe-webhook-admin-only: Himaya checked this suggested rule and it doesn't hold: a signed-in user who isn't an admin could call POST /api/stripe/webhook.
  The rule, as Himaya reads it: Each of `/api/stripe/webhook` checks on the server that the caller is an admin before reading or changing any data.
  Is this a rule for your app? Yes: himaya hunt confirm stripe-webhook-admin-only · No: himaya hunt dismiss stripe-webhook-admin-only --reason "..."

WORTH KEEPING (held today; save them so Himaya checks them every time)
- addresses-private: On table `addresses`, a signed-in user can read, add, change and delete only rows where the user in `user_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `addresses` at all. Admins: not covered by this promise. (himaya hunt confirm addresses-private)
- login-code-server-only: No user, including admins, can set `login_codes.code` directly, on insert, or through a view or function; only server code changes it. (himaya hunt confirm login-code-server-only)
- order-items-append-only: Once a row of `order_items` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role. (himaya hunt confirm order-items-append-only)
- order-item-price-server-only: No user, including admins, can set `order_items.unit_price_paise` directly, on insert, or through a view or function; only server code changes it. (himaya hunt confirm order-item-price-server-only)
- team-notes-tenant-isolation: Members of one team (`team_id`, membership in `team_members`) never read or change another team's rows in `team_notes`. (himaya hunt confirm team-notes-tenant-isolation)

UNVERIFIED IDEAS (check these yourself; Himaya can't test them)
- table:addresses: Phone numbers and street addresses should be changeable only by the person they belong to, never by another signed-in user or a visitor.
- table:login_codes: Login codes should be single-use and expire quickly, and a code should never be readable by the browser at all.
- table:orders: Guest orders (no user_id) should only be visible to the guest who placed them, for example through a signed link sent to their email.
- table:orders: An order's total and payment status should only change after the payment provider confirms the payment, never from the browser.
- table:order_items: Unit prices on order items should be copied from the product catalogue on the server, never accepted from the browser.
  …and 15 more not shown.

COULDN'T CHECK
- profiles-private: a test change to profiles failed even for the database owner (null value in column "id" of relation "profiles" violates not-null constraint). Add a seed: hint.
- team-notes-own-rows: A user couldn't read their own team notes, so Himaya can't tell whether the rule works. Check role_membership in himaya.md and the table's grants.

Dropped 6: login-codes-hidden isn't a valid promise; assistant-lookup-asks-first isn't a valid promise; assistant-reviews-asks-first isn't a valid promise; more than 20 ideas in one file; more than 20 ideas in one file; more than 20 ideas in one file
```

The owner's answers, again from what the shop's own profile already says (its `orders-private` promise and its `protected_columns`): yes to orders staying private and to the admin flag, credits and loyalty points being server-only. The other suggestions stay with the owner (`promise check` counts 12 still waiting: of the 17, two were the same server-price rule from two hunters, counted once, and 4 were saved).

```console
$ npx himaya hunt confirm orders-private .
Saved orders-private as a promise in himaya.md. Himaya will check: On table `orders`, a signed-in user can read, add, change and delete only rows where the user in `user_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `orders` at all. Admins: not covered by this promise.

$ npx himaya hunt confirm profiles-admin-flag-server-only .
Saved profiles-admin-flag-server-only as a promise in himaya.md. Himaya will check: No user, including admins, can set `profiles.is_admin` directly, on insert, or through a view or function; only server code changes it.

$ npx himaya hunt confirm profiles-credits-server-only .
Saved profiles-credits-server-only as a promise in himaya.md. Himaya will check: No user, including admins, can set `profiles.credits` directly, on insert, or through a view or function; only server code changes it.

$ npx himaya hunt confirm profiles-loyalty-server-only .
Saved profiles-loyalty-server-only as a promise in himaya.md. Himaya will check: No user, including admins, can set `profiles.loyalty_points` directly, on insert, or through a view or function; only server code changes it.

$ npx himaya promise check .
Himaya engine: 3 fix now · 9 next up · 23 later · 0 ignored · 7 checks fine · 0 promises kept · 4 broken · hunt: 12 need your answer
⚠ A promise was added on this branch: orders-private.
⚠ A promise was added on this branch: profiles-admin-flag-server-only.
⚠ A promise was added on this branch: profiles-credits-server-only.
⚠ A promise was added on this branch: profiles-loyalty-server-only.

orders-private (own-rows): Broken · 10 cases
  Himaya checked: On table `orders`, a signed-in user can read, add, change and delete only rows where the user in `user_id` is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch `orders` at all. Admins: not covered by this promise.
  First failing case: a visitor who isn't signed in could read a user's orders.
  Part of: DATA-01:c164aeee66

profiles-admin-flag-server-only (role-only-column): Broken · 4 cases
  Himaya checked: No user, including admins, can set `profiles.is_admin` directly, on insert, or through a view or function; only server code changes it.
  First failing case: a user could change their own profiles.is admin.
  Part of: DATA-04:617ada012c

profiles-credits-server-only (role-only-column): Broken · 4 cases
  Himaya checked: No user, including admins, can set `profiles.credits` directly, on insert, or through a view or function; only server code changes it.
  First failing case: a user could change their own profiles.credits.
  Part of: DATA-04:617ada012c

profiles-loyalty-server-only (role-only-column): Broken · 4 cases
  Himaya checked: No user, including admins, can set `profiles.loyalty_points` directly, on insert, or through a view or function; only server code changes it.
  First failing case: a user could change their own profiles.loyalty points.
  Part of: DATA-04:617ada012c
```

**What this shows.** The hunters proposed rules; the engine tested every one it could check in an in-memory copy of each database (the ones it couldn't check it listed, with the reason) and convicted only those it saw broken, with the first failing case; nothing became a problem until the owner said yes. Suggestions the engine couldn't read were dropped with the reason, and ideas no promise kind can express were listed as unverified, never as findings. Both apps got useful rules: a clinic's are about notes and analysts, a shop's about orders and profile fields.
