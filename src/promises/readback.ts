/**
 * The engine's own reading of a promise, in plain English, generated only from its kind and
 * parameters (docs/PROMISES.md: read-back). The owner compares it with their own sentence before
 * the promise is saved, so a mistranslation shows up before anything is checked.
 */
import type { ColumnPath, PromiseSpec } from "./schema.js";

const words = (s: string) => s.replace(/_/g, " ");
const roles = (r: readonly string[]) =>
  `people with the ${list(r.map(words))} role${r.length > 1 ? "s" : ""}`;
const who = (c: ColumnPath) =>
  c.via
    ? `the user in ${c.via.table}.${c.via.column} reached through \`${c.column}\``
    : `the user in \`${c.column}\``;
const list = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1] ?? ""}`;

export function readBack(p: PromiseSpec): string {
  switch (p.kind) {
    case "own-rows":
      return `On table \`${p.table}\`, a signed-in user can read, add, change and delete only rows where ${who(p.owner)} is their own ID, and can't hand a row to someone else. Visitors who aren't signed in can't touch \`${p.table}\` at all. Admins: not covered by this promise.`;
    case "parties-only":
      return `A row of \`${p.table}\` can be read or changed only by the people named on it (${list(p.parties.map(who))}). Other signed-in users, including people named on other rows, and visitors get nothing.`;
    case "shared-with":
      return `A row of \`${p.table}\` can be read by its owner (${who(p.owner)}) and by people it is shared with in \`${p.shares.table}\` (\`${p.shares.otherColumn}\`), and nobody else.${p.revoked ? ` Setting \`${p.revoked}\` on a share removes that person's access.` : " Deleting a share removes that person's access."}`;
    case "append-only":
      return `Once a row of \`${p.table}\` is written, nobody can change or delete it: not visitors, not other users, not the person who wrote it, and not any role.`;
    case "own-files":
      return `In the storage bucket \`${p.bucket}\`, each signed-in user can read, list, replace and delete only files in the folder named after their own user ID. Other users and visitors can't open, list, upload over or delete them.`;
    case "audience": {
      const parts: string[] = [];
      if (p.values.public)
        parts.push(`rows with \`${p.visibility}\` = "${p.values.public}" can be read by anyone`);
      if (p.values.followers)
        parts.push(
          `"${p.values.followers}" rows only by the author and people who follow them${p.followers ? ` (in \`${p.followers.table}\`)` : ""}`,
        );
      if (p.values.private)
        parts.push(`"${p.values.private}" rows only by the author (\`${p.owner}\`)`);
      if (p.values.draft) parts.push(`"${p.values.draft}" rows only by the author`);
      return `On table \`${p.table}\`, ${list(parts)}.${p.publishAt ? ` Before its \`${p.publishAt}\` time, a row is visible only to its author.` : ""}`;
    }
    case "hidden-columns":
      return `The columns ${list(p.columns.map((c) => `\`${c.table}.${c.column}\``))} can be read only by ${roles(p.visibleTo)}, directly or through any view or function; every other role and visitors never see their values, even when they can see the row.`;
    case "subscribers-only":
      return `${p.premium ? `Rows of \`${p.table}\` with \`${p.premium}\` set` : `Every row of \`${p.table}\``} can be read only by the author (\`${p.owner}\`) and users with an active entry in \`${p.entitlement.table}\` (\`${p.status.column}\` = "${p.status.active}"${p.endsAt ? ` and \`${p.endsAt}\` still in the future` : ""}). Expired, cancelled or never-subscribed users and visitors get nothing.`;
    case "blocks":
      return `When someone blocks another user in \`${p.blocks.table}\`, the blocked user can't read the blocker's rows in \`${p.table}\`${p.contact ? ` or add a row to \`${p.contact.table}\` addressed to them` : ""}.`;
    case "public-read-admin-write":
      return `Anyone can read \`${p.table}\`; only admins can add, change or delete its rows.`;
    case "role-only-column":
      return p.serverOnly
        ? `No user, including admins, can set \`${p.table}.${p.column}\` directly, on insert, or through a view or function; only server code changes it.`
        : `Only ${roles(p.roles)} can change \`${p.table}.${p.column}\`, directly, on insert, or through a view or function.`;
    case "tenant-isolation":
      return `Members of one team (\`${p.tenant}\`, membership in \`${p.members.table}\`) never read or change another team's rows in \`${p.table}\`.`;
    case "admin-only-action":
      return `Each of ${list(p.routes.map((r) => `\`${r}\``))} checks on the server that the caller is an admin before reading or changing any data.`;
    case "server-price":
      return `The amount charged by ${list(p.routes.map((r) => `\`${r}\``))} is always calculated on the server from the database, never taken from the browser.`;
    case "no-secrets-in-browser":
      return "No secret key (server keys, payment secrets, AI keys, the database admin key) reaches code that runs in the browser.";
    case "ai-asks-first":
      return `The AI can't ${list(p.actions.map((a) => a.replace(":", " ").replace(/-/g, " ")))} until the user confirms with their own click, outside the AI.`;
    case "unchecked":
      return "Himaya can't check this kind of promise yet. Review it yourself.";
  }
}
