/**
 * The plain-English steps each fix plan shows, and the comments and human steps fixes write
 * (docs/CHECKS.md: each check's Fix line). Kept here so wording stays consistent.
 */

export const DATA_FIX = {
  header: (check: string) =>
    `-- Himaya fix for ${check} (docs: Himaya CHECKS.md). Review before merging; Himaya never applies it itself.`,
  serverOnlyComment: (table: string) =>
    `-- ${table} has no column naming its owner: with row security on and no rules, only the server (service role) reaches it.`,
  serverOnlyFunction: (name: string) =>
    `-- ${name}() isn't called by the app's code, so only the server keeps the right to run it.`,
  adminHuman:
    "If a rule now checks app_metadata for the admin role, set that role from the server (Supabase dashboard or the admin API): users can't edit app_metadata themselves.",
  signedUrls: (bucket: string) =>
    `Switch the app's links to files in ${bucket} from getPublicUrl to createSignedUrl, so links expire.`,
  folderLayout: (bucket: string) =>
    `Upload each user's files in ${bucket} under a folder named with their user ID (userId/file.pdf): the new rules allow only that folder.`,
  serverChanges:
    "Change protected columns (admin flags, credits, plans) only from server code with the service role, after a server-side check.",
  membersHuman: (table: string) =>
    `Add a row to ${table} when someone joins a room (and remove it when they leave), and call supabase.realtime.setAuth() before subscribing: private channels check these rules.`,
  data01: [
    "Turn on row security for the table in a new migration.",
    "Add rules so each customer reads, adds, changes and deletes only their own rows (owner column = the signed-in user).",
    "Tables the profile lists as public get a read-for-everyone rule instead; writes stay with the server.",
  ],
  data02: [
    "Replace each flagged rule in a new migration: name the role, and check the row's owner in both USING and WITH CHECK.",
    "Read admin roles from app_metadata (set by the server), never user_metadata (editable by the user).",
    "Tables anyone may write to (a contact form) stay open, with a size limit on each text field; rate-limit the form too (HARD-02).",
  ],
  data03: [
    "Make the bucket private in a new migration.",
    "Add storage rules so each user reaches only their own folder.",
    "Serve files with signed links that expire.",
  ],
  data04: [
    "Stop customers updating the whole row: revoke UPDATE and grant it back only on safe columns.",
    "Change admin flags, credits, plans and points only from server code.",
  ],
  data05: [
    "Set a fixed, empty search_path on the function.",
    "Run it as the caller (SECURITY INVOKER) when the app calls it; otherwise let only the server run it.",
    "Recreate flagged views with security_invoker = true.",
  ],
  data06: [
    "Add an index that starts with the tenant column.",
    "Rewrite the rule so it compares the tenant column directly instead of joining on every row.",
  ],
  data07: [
    "Ask for a private channel in the code (config: { private: true }).",
    "Add rules on realtime.messages that let only the room's members receive and send.",
  ],
} as const;
