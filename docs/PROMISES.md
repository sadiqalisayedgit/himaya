# Himaya — promises (open format, v1)

## The idea

AI agents will rewrite an app's code again and again. Code is disposable; **intent is permanent**. A promise is one plain-English sentence about what the app must always or never do, plus a small structured form that a machine can check against **any** version of the code, whoever or whatever wrote it.

> "Customers can only see and change their own orders."
> "Only admins can make someone an admin."
> "The shopping assistant never refunds anything without the customer confirming."

Checks look for known mistakes. Promises look for **anything that breaks what the owner said must hold**, including mistakes nobody has named yet. Together they make up the app's constitution.

This format is published as an **open standard** (Apache-2.0, versioned) so other tools, coding agents and AI labs can read and check the same promises. Himaya is one implementation, not the owner of the idea.

## Where promises live

In the YAML block of `himaya.md`:

```yaml
promises:
  - id: orders-private
    says: "Customers can only see and change their own orders."
    kind: own-rows
    table: orders
    owner: user_id
  - id: admin-flag
    says: "Only admins can make someone an admin."
    kind: admin-only-column
    column: profiles.is_admin
  - id: assistant-asks-first
    says: "The shopping assistant never refunds or changes orders without the customer confirming."
    kind: ai-asks-first
    actions: [refund, "update:orders"]
```

- `says` is for humans. **The engine never reads it.** (The wall between the engine and English stays intact.)
- `kind` and its parameters are what the engine checks.
- The user's coding agent drafts `kind` and parameters from the user's words. Then the **engine writes its own reading back in English**, generated from the parameters only, so the user can compare the two before saying yes:

  > You wrote: "Customers can only see and change their own orders."
  > Himaya will check: on table `orders`, a signed-in user can read, add, change and delete only rows where `user_id` is their own ID. Visitors who aren't signed in can't touch `orders` at all. Admins: not covered by this promise.
  > Is this what you meant?

  A mistranslation by the agent shows up here, in front of the user, before anything is checked.

## Kinds in v1

| Kind | Promise it expresses | How it's checked |
|---|---|---|
| `own-rows` | Each user can only see and change their own rows in a table | **Database, every case:** in PGlite, generated rows owned by user A, user B and (if roles exist) an admin; every role (visitor, A, B, admin) × every action (read, add, change, delete, change owner column). |
| `public-read-admin-write` | Everyone can read a table; only admins change it | Database, every case, as above |
| `admin-only-column` | Only admins can change a column (role, plan, credits, owner) | Database, every case: direct updates, inserts with the column set, and every function or view that can reach it (DATA-04, DATA-05 logic) |
| `tenant-isolation` | Members of one team never see or change another team's rows | Database, every case, with two generated teams of two members each |
| `parties-only` | Only the people named on a row can see it (patient and their doctor, buyer and seller, the two people in a chat) | Database, every case: generated rows with two parties and one outsider; every role and action, including an outsider who is also logged in |
| `shared-with` | A row is visible to its owner and to people it has been explicitly shared with, and nobody else (documents, notes, albums, medical records shared with family) | Database, every case: owner, a person it's shared with, a person it was shared with and then un-shared, a stranger |
| `append-only` | Once written, rows can't be changed or deleted, even by the person who wrote them (audit logs, medical notes, chat history, grades after release, transaction ledgers) | Database, every case: every role tries `update` and `delete` on its own and others' rows; `insert` still works for those allowed |
| `own-files` | Each user can only read and replace their own uploaded files (avatars, ID scans, medical scans, homework, invoices) | Supabase Storage policies replayed in PGlite: every role tries to read, list, upload over and delete files in their own and others' folders, and visitors try too |
| `audience` | Each row is seen only by the audience its own setting allows: public, followers, only me, draft, or not before its publish time (social posts, news drafts and embargoes, unpublished research) | Database, every case: generated rows for every visibility value and for publish times in the past and future; viewers: owner, follower, signed-in stranger, visitor, and any editor role |
| `hidden-columns` | Some columns are readable only by certain roles, even when the row itself is visible (participants' names hidden from analysts, reviewers hidden from authors, salaries, an opponent's cards) | Database, every case: every role selects each listed column directly and through every view and function that exposes it |
| `subscribers-only` | Premium rows are readable only by users with an active subscription (paywalled articles, creator posts, paid lessons) | Database, every case: active subscriber, expired, cancelled, never subscribed, visitor |
| `blocks` | If A blocks B, B can't see A's content or contact A (social, dating, community, chat) | Database, every case: blocked user, unblocked user, stranger, on A's content and on A's inbox |
| `role-only-column` | Only certain roles can change a column ("only editors publish", "only teachers set grades"), or, with `server-only: true`, **no user at all**, only server code (scores, coins, XP, balances, like counts) | Database, every case: every role, including admins for `server-only`, tries to set the column directly, on insert, and through every function or view that can reach it |
| `admin-only-action` | Only admins can call a route or server action | Code: every listed route has a server-side admin check before any data access (static). With `himaya promise test`: route handlers called with visitor, user and admin sessions (mocked) |
| `server-price` | Payers always pay the price set on the server (shop checkout, subscription plans, course fees, booking deposits) | Code: static (PAY-01 logic). With `promise test`: checkout called with altered amounts, quantities and currencies |
| `no-secrets-in-browser` | No secret key ever reaches the browser | Code: static (SEC-01 and SEC-03 logic) over the whole client module graph |
| `ai-asks-first` | The AI never takes these actions without the user confirming | Code: static (AI-03 and AI-05 logic): each listed action needs a confirmation step the model can't trigger |

For `own-rows`, `owner` is either a column on the table (`owner: user_id`) or a path through a foreign key when ownership lives on a parent row (`owner: order_id -> orders.user_id`). For `tenant-isolation`, `tenant` names the team column and `members` names the membership table. For `parties-only`, `parties` lists the columns naming the people allowed (`parties: [patient_id, doctor_id]`). For `shared-with`, `owner` names the owner column and `shares` names the sharing table and its columns (`shares: record_shares(record_id, user_id)`). For `audience`, `visibility` names the column and maps its values (`public`, `followers`, `private`, `draft`), `followers` names the follow table, and `publish_at` optionally names the publish-time column. For `hidden-columns`, `columns` lists them and `visible_to` lists the roles allowed. For `subscribers-only`, `premium` names the flag column (or omit it to cover every row) and `entitlement` names the subscription table and its active condition. For `blocks`, `blocks` names the table (`blocker_id`, `blocked_id`) and `contact` optionally names the messages table. For `role-only-column`, `roles` lists who may change it, or set `server-only: true`; `admin-only-column` is the same kind with `roles: [admin]` and stays valid. For `own-files`, `bucket` names the Storage bucket and `folder` says how files are grouped (default: the user's ID as the first folder).

When Himaya can't invent a value for a required column (a code in a fixed format, say), add a `seed:` hint to the same YAML block: `seed: { stores.code: "HIM-{n}" }`. `{n}` becomes a four-digit counter, so unique columns still work.

**Promises fit any kind of app.** A few examples of what owners say, and the kind that checks it:

| App | Promise in the owner's words | Kind |
|---|---|---|
| Clinic or telehealth | "Only a patient and their own doctor can read the patient's notes." | `parties-only` |
| Clinic or telehealth | "Medical notes can never be edited after they're written." | `append-only` |
| School or course platform | "Students only see their own grades; only teachers change them." | `own-rows` + `admin-only-column` |
| Team SaaS | "One company's data is never visible to another company." | `tenant-isolation` |
| Notes or documents app | "A note is private unless I share it, and un-sharing really removes access." | `shared-with` |
| Chat or community | "Only the people in a conversation can read it." | `parties-only` |
| HR or payroll | "Employees can't change their own salary or role." | `admin-only-column` |
| Bookings marketplace | "Only the guest and the host can see a booking." | `parties-only` |
| Any app with uploads | "Nobody can open another user's uploaded ID." | `own-files` |
| Any app with an AI assistant | "The assistant never sends emails or deletes anything without asking me." | `ai-asks-first` |
| Fintech or wallet | "Transactions can never be edited or deleted." | `append-only` |
| Fintech or wallet | "Nobody can set their own balance; only the server changes it." | `role-only-column` (`server-only`) |
| Social media | "Followers-only posts are seen only by my followers." | `audience` |
| Social media | "If I block someone, they can't see my posts or message me." | `blocks` |
| Social media | "Nobody can change their own like or follower counts." | `role-only-column` (`server-only`) |
| News or blog | "Drafts and embargoed stories stay hidden until their publish time." | `audience` |
| News or blog | "Paywalled articles are only for active subscribers." | `subscribers-only` |
| News or blog | "Only editors can publish." | `role-only-column` |
| Research or surveys | "Analysts see answers but never participants' names or emails." | `hidden-columns` |
| Research or surveys | "Unpublished results stay inside the project team." | `tenant-isolation` + `audience` |
| Games | "Players can never set their own score, coins or XP." | `role-only-column` (`server-only`) |
| Games | "Nobody can see an opponent's hidden cards." | `hidden-columns` |
| Courses | "Paid lessons only for enrolled students." | `subscribers-only` |

A promise in words that doesn't fit a kind is kept in `himaya.md` with `kind: unchecked`. It's listed in every report as **"Not checkable by Himaya yet"**, never as kept.

## Results, in honest words

| Status | Meaning | Example line |
|---|---|---|
| **Kept** | Every case Himaya tried held | "Kept · 4 roles × 5 actions on `orders` (20 cases)" |
| **Broken** | At least one case failed; the first failing case is shown in plain words, no payloads | "Broken · a signed-in customer could read another customer's order" |
| **Can't check** | Himaya couldn't set up the check | "Can't check · couldn't create test rows for `orders`: column `store_id` needs a value. Add a `seed:` hint." |
| **Not checkable yet** | `kind: unchecked` | "Not checkable by Himaya yet · review this yourself" |

"Kept" means every generated case for every role and action held **in Himaya's model of the app** (the migrations and code in this branch). It is not a statement that the app is secure. Never write "proved".

## How broken promises are ranked

- A broken promise with the same root cause as an engine finding (same table or route, mapped check family) is **merged into that finding**, which gains the line "This also breaks your promise: …". One problem, one pull request.
- A broken promise with **no matching finding** becomes its own item (`PROMISE:<id>`): severity critical, exposure from who can break it, data from the promised table. These are the mistakes no check names, and the reason promises exist.
- When scores tie, items that break a promise rank above those that don't: the owner said this matters.

## Fixes and verification

A broken promise is fixed through the normal flow. The engine generates the promise's case grid as an **engine-owned proof suite** (`tests/himaya/promise-<id>.test.ts`, hash recorded), and `himaya verify PROMISE:<id>` runs it: cases must fail before the fix and all hold after it, and legitimate use (the owner can still do their own thing) must still work.

## Commands

```
npx himaya promise list            # every promise and its status
npx himaya promise check           # database and static checks (also part of every scan)
npx himaya promise test            # also runs code promises against route handlers with mocked clients (runs project code, like npm test)
npx himaya promise explain <id>    # the engine's own English reading of a promise
npx himaya promise template        # the kinds and their parameters, for agents
```

## Safety rules for promises

- The engine never reads `says`. It only reads `kind` and parameters, validated against a strict schema.
- Parameters name tables, columns, routes and actions in the user's own project. Unknown names are an error, not a guess.
- `scan` and `promise check` never run project code (database checks run in PGlite; code checks are static). Only `promise test` runs route handlers, with every client mocked, and only when the user runs it.
- Promise results are listed in the engine's `summaryLine` ("2 promises kept · 1 broken"), so a manipulated agent can't hide a broken promise.
- Changing or removing a promise on a branch is reported first, like ignore-list changes: "A promise was changed on this branch: orders-private."

## Versioning the format

`promises:` blocks may set `format: himaya-promises/1`. New kinds are added in minor versions; a kind's meaning never changes within a major version. Tools that don't know a kind must report it as not checkable, never as kept.
