/** Plain-English wording for the database checks' individual rules (DATA-02 and friends). */

export const DATA02 = {
  everyRow: (who: "Anyone" | "Any logged-in user", cmd: string, table: string) => {
    const verb =
      cmd === "SELECT"
        ? "see every row of"
        : cmd === "INSERT"
          ? "add rows to"
          : cmd === "DELETE"
            ? "delete every row of"
            : cmd === "ALL"
              ? "read and change anything in"
              : "change every row of";
    return `${who} can ${verb} ${table}.`;
  },
  everyRowWhy: (policy: string, table: string, open: string) =>
    `The rule "${policy}" on ${table} allows every row (${open}).`,
  publicForm: (table: string) => `Anyone can add rows to ${table}.`,
  publicFormWhy: () =>
    "This is meant to be public (a form), but nothing limits how often. Add a rate limit (see HARD-02).",
  noRole: (table: string) => `A rule on ${table} also applies to visitors who aren't logged in.`,
  noRoleWhy: (policy: string) =>
    `The rule "${policy}" names no role, so it applies to everyone, including visitors.`,
  loginOnly: (table: string, cmd: string) =>
    `Any logged-in customer can ${cmd === "SELECT" ? "see" : "see and change"} every ${table} row.`,
  loginOnlyWhy: (policy: string) =>
    `The rule "${policy}" only checks that someone is logged in, not that the row is theirs.`,
  moveRow: (table: string) => `A customer can move their ${table} into someone else's account.`,
  moveRowWhy: (policy: string, check: string) =>
    `The rule "${policy}" doesn't check that the changed row still belongs to the user (${check}).`,
  userMetadata: (table: string) => `Anyone can give themselves access to ${table}.`,
  userMetadataWhy: (policy: string) =>
    `The rule "${policy}" trusts user_metadata, which every user can change themselves.`,
  fixOwner:
    "The fix limits the rule to the row's owner, names who it applies to, and checks the new row on every change.",
  fixRateLimit: "The fix keeps the form open and adds a rate limit to the route that writes it.",
  criticalWhy: "Visitors can change a sensitive table.",
  formWhy: "A public form table: the risk is abuse, so rate limiting matters most.",
};

export const DATA_SEVERITY = {
  publicTableLow: "Listed as a public table with no user-specific columns.",
  publicByDesign: (table: string) =>
    `Nothing in ${table} points to a person, so it may be meant to be public. If it is, list it under public_tables in himaya.md and Himaya will stop mentioning it; if it isn't, limit who the rule lets read.`,
  definerCritical: "Visitors can call it, and it reads or writes a sensitive table.",
  definerRoleAnswer:
    "It only reads, and only answers yes or no (or which role someone has), so it can reveal little more than that.",
  definerCallerOnly:
    "It compares its rows or arguments with the signed-in caller, so it mostly works on the caller's own data.",
  definerStaffOnly:
    "It refuses anyone who isn't an admin before doing anything else, so ordinary users and visitors can't use it.",
  definerReadsOpen:
    "It only answers yes or no from tables everyone who can call it can already read in full, so it reveals nothing your rules hide.",
  definerYesNo:
    "It only reads, takes nothing but user IDs and answers yes or no, so it reveals one fact per ID and can't be used to search.",
  staffPublished:
    "Only staff can change this table and it holds no contact details, so signed-in users reading it is likely how the app works.",
  noSignInApp:
    "Nobody signs in anywhere in this app and the table holds nothing about a person, so it is shared by design. Anyone can change it; if that matters, add sign-in.",
  viewCritical: "Visitors can read it, and it shows a sensitive table.",
  noRoleButRole:
    "The rule names no role, but only lets signed-in users with a role through (an admin check), so visitors get nothing.",
  noRoleButOwner:
    "The rule names no role, but only matches rows tied to the signed-in user, so visitors get nothing.",
  notReachable: "The table isn't reachable through the API (its privileges are revoked).",
};

export const DATA_EXPLAIN = {
  definer: (fn: string, anyone: boolean, fixedPath: boolean, filters: boolean) =>
    `The function ${fn}() runs with its owner's rights (security definer), ${anyone ? "anyone" : "any logged-in user"} can call it${fixedPath ? "" : ", its search path isn't fixed"}${filters ? "" : ", and it doesn't limit results to the caller"}.`,
  view: (view: string, materialized: boolean, over: readonly string[]) =>
    `The ${materialized ? "materialized view" : "view"} ${view} reads ${over.join(", ")} with its owner's rights, so row security on ${over.length === 1 ? "that table" : "those tables"} doesn't apply.`,
  selfEdit: (table: string, cols: readonly string[]) =>
    `Users can update their own ${table} row, and nothing stops them changing ${cols.join(", ")}.`,
  selfEditTitle: (cols: readonly string[]) =>
    `Any customer can change their own ${cols.join(", ")}.`,
  channel: (topic: string, problem: string) => `The live channel "${topic}" is ${problem}.`,
  channelOpen: "opened without private: true",
  channelNoRule: "private, but no rule on realtime.messages checks who may join or send",
  broadcastTrigger: (table: string, fn: string) =>
    `Changes to ${table} are broadcast by the trigger function ${fn}() to a live channel that no rule on realtime.messages guards.`,
};

/** Questions for "Needs your answer": the consequence, then whether it's intended. */
export const DATA_ASK = {
  withDetails: (consequence: string, columns: readonly string[]) =>
    `${consequence.replace(/[.\s]+$/, "")}${columns.length ? `, including ${listWords(columns)}` : ""}. Is that intended?`,
  definer: (name: string, anon: boolean) =>
    `${anon ? "Anyone, even without logging in," : "Any signed-in user"} can call ${name}(), which runs with the database owner's rights, so your row rules don't apply to it. Is that intended?`,
  view: (name: string, anon: boolean, over: readonly string[]) =>
    `${anon ? "Anyone, even without logging in," : "Any signed-in user"} can read the view ${name}, which shows ${listWords(over)} with the owner's rights, so their row rules don't apply. Is that intended?`,
};

function listWords(items: readonly string[]): string {
  const xs = items.map((x) => `\`${x}\``);
  return xs.length <= 1
    ? (xs[0] ?? "")
    : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1] ?? ""}`;
}
