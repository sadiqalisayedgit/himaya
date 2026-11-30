/** Plain-English text for the promise commands (docs/PROMISES.md). */

/** `himaya promise template`: every kind and its parameters, for the user's coding agent. */
export const PROMISE_TEMPLATE = `# Himaya promise kinds (format himaya-promises/1). Put promises in the YAML block of himaya.md.
# "says" is the owner's own sentence; Himaya never reads it. Only kind and parameters are checked.
# Before saving, show the owner the output of "himaya promise explain <id>" beside their sentence.
promises:
  - id: orders-private
    says: "Customers can only see and change their own orders."
    kind: own-rows
    table: orders
    owner: user_id                      # or "order_id -> orders.user_id" for a child table
  - id: notes-parties
    says: "Only the patient and their doctor can read a note."
    kind: parties-only
    table: notes
    parties: [patient_id, doctor_id]
  - id: records-shared
    kind: shared-with
    table: records
    owner: owner_id
    shares: record_shares(record_id, user_id)   # table(row column, user column)
    revoked: revoked_at                  # optional
  - id: notes-final
    kind: append-only
    table: notes
  - id: scans-private
    kind: own-files
    bucket: scans
    folder: user-id
  - id: posts-audience
    kind: audience
    table: posts
    owner: author_id
    visibility: visibility
    values: { public: public, followers: followers, private: only_me, draft: draft }
    followers: follows(follower_id, followee_id)   # optional
    publish_at: publish_at              # optional
  - id: analyst-blind
    kind: hidden-columns
    columns: [patients.full_name]
    visible_to: [doctor]
  - id: premium-paid
    kind: subscribers-only
    table: posts
    owner: author_id
    premium: is_premium                 # optional
    entitlement: subscriptions(user_id, creator_id)
    status: { column: status, active: active, expired: expired, cancelled: cancelled }
    ends_at: ends_at                    # optional
  - id: blocks-respected
    kind: blocks
    table: posts
    owner: author_id
    blocks: blocks(blocker_id, blocked_id)
    contact: messages(sender_id, recipient_id)   # optional
  - id: catalog-admin
    kind: public-read-admin-write
    table: products
  - id: admin-flag
    kind: admin-only-column
    column: profiles.is_admin
  - id: grades-teachers
    kind: role-only-column
    column: grades.score
    roles: [teacher]                    # or server-only: true for no user at all
  - id: teams-apart
    kind: tenant-isolation
    table: projects
    tenant: team_id
    members: team_members(user_id, team_id)
  - id: admin-routes
    kind: admin-only-action
    routes: [/api/admin/refund]
  - id: fair-price
    kind: server-price
    routes: [/api/checkout]
  - id: no-secrets
    kind: no-secrets-in-browser
  - id: assistant-asks-first
    kind: ai-asks-first
    actions: [refund, update:orders]
  - id: anything-else
    kind: unchecked                     # kept as a note; never reported as kept
`;

export const PROMISE_STATUS = {
  kept: "Kept",
  broken: "Broken",
  "cant-check": "Can't check",
  "not-yet": "Not checkable yet",
  invalid: "Invalid",
} as const;

/** `himaya promise test`: code promises run against the app's handlers (or read, and said so). */
export const PROMISE_TEST = {
  none: "This app has no code promises to test (server-price, admin-only-action, no-secrets-in-browser, ai-asks-first).\n",
  line: (
    id: string,
    status: "kept" | "broken" | "cant-check",
    how: "run" | "read",
    cases: number,
  ) =>
    `${id}: ${PROMISE_STATUS[status]} (${cases} case${cases === 1 ? "" : "s"} ${how === "run" ? "run against the app's own handlers" : "checked by reading the code"})`,
} as const;

/** First failing cases of code promises, in the owner's terms (docs/PROMISES.md). */
export const CODE_PROMISE_FAILURES = {
  noRoute: (routes: readonly string[]) =>
    `there's no route ${routes.map((r) => `"${r}"`).join(", ")} in this app`,
  adminPage: (route: string) => `a signed-in user who isn't an admin could open ${route}`,
  adminMethod: (method: string, route: string) =>
    `a signed-in user who isn't an admin could call ${method} ${route}`,
  adminAction: (action: string | null, route: string) =>
    `a signed-in user who isn't an admin could call ${action === null ? "the page's server action" : `the server action ${action}`} on ${route}`,
  aiAction: (action: string, tool: string) =>
    `the AI could ${action.replace(":", " ").replace(/-/g, " ")} through the tool ${tool} without the user confirming`,
  noAiTools: "there are no AI tools in this app to check",
  aiUnreadable: (tools: readonly string[]) =>
    `the tool${tools.length === 1 ? "" : "s"} ${tools.join(", ")} change${tools.length === 1 ? "s" : ""} data through a database library or database function Himaya can't read yet (Prisma, Drizzle, MongoDB, raw SQL or rpc); check ${tools.length === 1 ? "it" : "them"} yourself`,
  noTable: (table: string) => `there's no table "${table}"`,
  serverPrice: (route: string, where: string) =>
    `a buyer could change the amount ${route} charges (${where})`,
} as const;
