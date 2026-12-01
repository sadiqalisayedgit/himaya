/**
 * Compares two access maps and says only what changed: wider (🔓), narrower (🔒) or a broken
 * promise (⚠️). Deterministic: the same two maps always give the same lines.
 */
import type { AccessMap, Action, Who } from "./accessmap.js";

export type Change = {
  kind: "wider" | "narrower" | "broken-promise" | "promise-kept" | "promise-unchecked";
  key: string;
  sentence: string;
};

const WHO: Record<Who, string> = {
  visitor: "Visitors who aren't logged in",
  own: "Signed-in users",
  other: "Signed-in users",
  "signed-in": "Signed-in users",
  admin: "Admins",
};

/**
 * A table name from the project, safe to put between code quotes in Markdown: a crafted name
 * (backticks, brackets, a link) can't break out into a pull-request comment or report.
 */
export const ident = (t: string) => t.replace(/[^\w.$-]/g, "_").slice(0, 63);

const ACTION: Record<Action, (t: string, who: Who) => string> = {
  read: (t, who) =>
    who === "own"
      ? `read their own rows in \`${ident(t)}\``
      : who === "other"
        ? `read other users' rows in \`${ident(t)}\``
        : `read \`${ident(t)}\``,
  add: (t, who) =>
    who === "own"
      ? `add rows to \`${ident(t)}\` for themselves`
      : who === "other"
        ? `add rows to \`${ident(t)}\` in other users' names`
        : `add rows to \`${ident(t)}\``,
  change: (t, who) =>
    who === "own"
      ? `change their own rows in \`${ident(t)}\``
      : who === "other"
        ? `change other users' rows in \`${ident(t)}\``
        : `change rows in \`${ident(t)}\``,
  delete: (t, who) =>
    who === "own"
      ? `delete their own rows in \`${ident(t)}\``
      : who === "other"
        ? `delete other users' rows in \`${ident(t)}\``
        : `delete rows in \`${ident(t)}\``,
  "give-away": (t) => `hand their rows in \`${ident(t)}\` to someone else`,
};

function sentence(table: string, key: string, now: boolean, isNew: boolean): string {
  const [who = "visitor", action = "read"] = key.split(":") as [Who, Action];
  const subject = WHO[who] ?? "Someone";
  const what = (ACTION[action] ?? ACTION.read)(table, who);
  return `${subject} can ${now ? "now" : "no longer"} ${what}${isNew ? " (new table)" : ""}.`;
}

export function compareMaps(base: AccessMap, head: AccessMap): Change[] {
  const out: Change[] = [];
  for (const [table, entries] of Object.entries(head.tables)) {
    // A table Himaya couldn't check before can't be compared: run.ts reports it instead.
    if (table in base.unknown) continue;
    const before = base.tables[table];
    const isNew = !(table in base.tables);
    for (const [key, allowed] of Object.entries(entries)) {
      const was = before?.[key] ?? false;
      if (allowed && !was)
        out.push({
          kind: "wider",
          key: `${table}|${key}`,
          sentence: sentence(table, key, true, isNew),
        });
      if (!allowed && was)
        out.push({
          kind: "narrower",
          key: `${table}|${key}`,
          sentence: sentence(table, key, false, false),
        });
    }
  }
  for (const [table, entries] of Object.entries(base.tables)) {
    if (table in head.tables || table in head.unknown) continue;
    if (Object.values(entries).some(Boolean))
      out.push({
        kind: "narrower",
        key: `${table}|removed`,
        sentence: `The table \`${table}\` is gone, with everything anyone could do to it.`,
      });
  }
  if (!base.codeError && !head.codeError) {
    for (const [key, text] of Object.entries(head.code))
      if (!(key in base.code))
        out.push({ kind: "wider", key: `code|${key}`, sentence: `New: ${text}` });
    for (const [key, text] of Object.entries(base.code))
      if (!(key in head.code))
        out.push({ kind: "narrower", key: `code|${key}`, sentence: `Fixed: ${text}` });
  }
  for (const [id, status] of Object.entries(head.promises)) {
    const was = base.promises[id];
    if (status === "broken" && was !== "broken")
      out.push({
        kind: "broken-promise",
        key: `promise|${id}`,
        sentence: `This breaks your promise ${id}: ${head.failures[id] ?? "a case failed"}.`,
      });
    // A promise Himaya could check before and can't now: nobody can see whether it still holds.
    if (was === "kept" && (status === "cant-check" || status === "not-yet" || status === "invalid"))
      out.push({
        kind: "promise-unchecked",
        key: `promise|${id}`,
        sentence: `Himaya can no longer check your promise ${id}, so it can't say whether it still holds.`,
      });
    if (status === "kept" && was === "broken")
      out.push({
        kind: "promise-kept",
        key: `promise|${id}`,
        sentence: `Your promise ${id} holds again.`,
      });
  }
  return out;
}
