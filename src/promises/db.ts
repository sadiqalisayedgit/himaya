/**
 * Database promise grids (docs/PROMISES.md): every role × action the promise covers, tried in
 * PGlite on generated rows, each case rolled back. "Kept" means every case held in Himaya's model
 * of the app (the migrations on this branch), never that the app is secure.
 */
import { randomUUID } from "node:crypto";
import type { Schema } from "../engine/schema.js";
import type { Profile, RoleMembership } from "../engine/profile.js";
import type { ColumnPath, PromiseSpec } from "./schema.js";
import { CantCheck, VISITOR, World, signedIn, type Principal, type Row } from "./world.js";

export type GridResult = {
  status: "kept" | "broken" | "cant-check";
  cases: number;
  firstFailure?: string;
  reason?: string;
  /** Someone who isn't signed in can break it (for ranking: public exposure). */
  visitorCanBreak: boolean;
};

type Case = { says: string; visitor: boolean; held: () => Promise<boolean> };

const words = (s: string) => s.replace(/_/g, " ");
const singular = (s: string) => words(s).replace(/ies$/, "y").replace(/s$/, "");
const roleWord = (col: string) => words(col.replace(/_id$/, ""));
const article = (w: string) => (/^[aeiou]/i.test(w) ? "an" : "a");

/** Resolves a column path to a value tied to `user`: the user's ID, or a parent row's key. */
async function ownerValue(
  w: World,
  table: string,
  path: ColumnPath,
  user: string,
): Promise<unknown> {
  if (!path.via) return user;
  const parent = await w.insert(path.via.table, { [path.via.column]: user });
  const fk = w.table(table).foreignKeys.find((f) => f.columns[0] === path.column);
  return parent[fk?.refColumns[0] ?? w.pk(path.via.table)];
}

/** Columns that name a user (owner, author…), filled with the given user when generating rows. */
function userColumns(w: World, table: string): string[] {
  const t = w.table(table);
  return t.foreignKeys
    .filter((f) => f.refSchema === "auth" && f.refTable === "users" && f.columns.length === 1)
    .map((f) => f.columns[0] ?? "");
}

async function runCases(cases: Case[]): Promise<GridResult> {
  let firstFailure: string | undefined;
  let visitorCanBreak = false;
  for (const c of cases) {
    if (await c.held()) continue;
    firstFailure ??= c.says;
    if (c.visitor) visitorCanBreak = true;
  }
  return firstFailure
    ? { status: "broken", cases: cases.length, firstFailure, visitorCanBreak }
    : { status: "kept", cases: cases.length, visitorCanBreak: false };
}

/** Principals for the profile's roles (doctor, analyst, admin…). */
async function roleMembers(
  w: World,
  profile: Profile,
  prefix: string,
  exclude: readonly string[] = [],
): Promise<Principal[]> {
  const out: Principal[] = [];
  for (const [role, m] of Object.entries(profile.roleMembership)) {
    if (exclude.includes(role)) continue;
    out.push({
      ...(await w.member(`${prefix}-${role}`, role, membershipShape(m))),
      label: `${article(role)} ${words(role)}`,
    });
  }
  return out;
}

function membershipShape(m: RoleMembership): {
  table?: string;
  userColumn?: string;
  where?: Row;
  appMetadata?: Row;
} {
  return "appMetadata" in m
    ? { appMetadata: m.appMetadata }
    : { table: m.table, userColumn: m.userColumn, ...(m.where ? { where: m.where } : {}) };
}

/** An expression that changes a column's value, by type. */
function changeExpr(type: string, col: string): string {
  const c = `"${col}"`;
  if (/^(integer|bigint|smallint|numeric|real|double)/.test(type)) return `${c} = ${c} + 1`;
  if (type === "boolean") return `${c} = not ${c}`;
  if (/^timestamp|^date/.test(type)) return `${c} = ${c} + interval '1 day'`;
  if (type === "uuid") return `${c} = gen_random_uuid()`;
  return `${c} = coalesce(${c}, '') || '-changed'`;
}

function changeableColumn(
  w: World,
  table: string,
  avoid: readonly string[],
): { name: string; type: string } {
  const t = w.table(table);
  const col =
    t.columns.find(
      (c) =>
        !avoid.includes(c.name) &&
        !t.primaryKey.includes(c.name) &&
        !t.foreignKeys.some((f) => f.columns.includes(c.name)),
    ) ?? t.columns.find((c) => !t.primaryKey.includes(c.name));
  if (!col) throw new CantCheck(`${table} has no column Himaya can try to change`);
  return { name: col.name, type: col.type };
}

// ---------- kinds ----------

async function ownRows(w: World, p: Extract<PromiseSpec, { kind: "own-rows" }>): Promise<Case[]> {
  const pk = w.pk(p.table);
  const a = await w.user("user-a");
  const b = await w.user("user-b");
  const ownerA = await ownerValue(w, p.table, p.owner, a);
  const ownerB = await ownerValue(w, p.table, p.owner, b);
  const rowA = await w.insert(p.table, { [p.owner.column]: ownerA });
  const id = rowA[pk];
  const A = signedIn("user A", a);
  const B = signedIn("another signed-in user", b);
  const change = changeableColumn(w, p.table, [p.owner.column]);
  const newRow = await w.values(p.table, { [p.owner.column]: ownerA });
  delete newRow[pk];
  const t = words(p.table);
  return [
    {
      says: `a visitor who isn't signed in could read a user's ${t}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
    {
      says: `a visitor who isn't signed in could change a user's ${t}`,
      visitor: true,
      held: async () =>
        (await w.update(VISITOR, p.table, id, changeExpr(change.type, change.name))) === 0,
    },
    {
      says: `a visitor who isn't signed in could delete a user's ${t}`,
      visitor: true,
      held: async () => (await w.remove(VISITOR, p.table, id)) === 0,
    },
    {
      says: `a visitor who isn't signed in could add ${t} rows for a user`,
      visitor: true,
      held: async () => !(await w.canInsert(VISITOR, p.table, newRow)),
    },
    {
      says: `a signed-in customer could read another customer's ${t}`,
      visitor: false,
      held: async () => (await w.visible(B, p.table, [id])) === 0,
    },
    {
      says: `a signed-in customer could change another customer's ${t}`,
      visitor: false,
      held: async () =>
        (await w.update(B, p.table, id, changeExpr(change.type, change.name))) === 0,
    },
    {
      says: `a signed-in customer could delete another customer's ${t}`,
      visitor: false,
      held: async () => (await w.remove(B, p.table, id)) === 0,
    },
    {
      says: `a signed-in customer could add ${t} rows owned by someone else`,
      visitor: false,
      held: async () => !(await w.canInsert(B, p.table, newRow)),
    },
    {
      says: `a customer could hand their ${singular(p.table)} to another customer`,
      visitor: false,
      held: async () =>
        (await w.update(A, p.table, id, `"${p.owner.column}" = $1`, [ownerB])) === 0,
    },
  ];
}

async function partiesOnly(
  w: World,
  p: Extract<PromiseSpec, { kind: "parties-only" }>,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const row: Row = {};
  const others: { path: ColumnPath; user: string }[] = [];
  for (const [i, path] of p.parties.entries()) {
    row[path.column] = await ownerValue(w, p.table, path, await w.user(`party-${i}`));
  }
  // A second row with its own parties: the same kinds of people, on someone else's row.
  const row2: Row = {};
  for (const [i, path] of p.parties.entries()) {
    const u = await w.user(`other-party-${i}`);
    others.push({ path, user: u });
    row2[path.column] = await ownerValue(w, p.table, path, u);
  }
  const r = await w.insert(p.table, row);
  await w.insert(p.table, row2);
  const id = r[pk];
  const outsider = signedIn("a signed-in outsider", await w.user("outsider"));
  const t = words(p.table);
  const first = roleWord(p.parties[0]?.column ?? "owner");
  const change = changeableColumn(
    w,
    p.table,
    p.parties.map((x) => x.column),
  );
  const cases: Case[] = [
    {
      says: `a visitor who isn't signed in could read ${t}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
    {
      says: `a signed-in user who isn't on a ${singular(p.table)} could read it`,
      visitor: false,
      held: async () => (await w.visible(outsider, p.table, [id])) === 0,
    },
    {
      says: `a signed-in user who isn't on a ${singular(p.table)} could change it`,
      visitor: false,
      held: async () =>
        (await w.update(outsider, p.table, id, changeExpr(change.type, change.name))) === 0,
    },
    {
      says: `a signed-in user who isn't on a ${singular(p.table)} could delete it`,
      visitor: false,
      held: async () => (await w.remove(outsider, p.table, id)) === 0,
    },
  ];
  for (const o of others) {
    const who = signedIn(
      `${article(roleWord(o.path.column))} ${roleWord(o.path.column)} on another row`,
      o.user,
    );
    const role = roleWord(o.path.column);
    const says =
      role === first
        ? `${article(role)} ${role} could read another ${role}'s ${t}`
        : `${article(role)} ${role} could read the ${t} of ${article(first)} ${first} who isn't theirs`;
    cases.push({
      says,
      visitor: false,
      held: async () => (await w.visible(who, p.table, [id])) === 0,
    });
    cases.push({
      says: says.replace("could read", "could change"),
      visitor: false,
      held: async () =>
        (await w.update(who, p.table, id, changeExpr(change.type, change.name))) === 0,
    });
  }
  return cases;
}

async function sharedWith(
  w: World,
  p: Extract<PromiseSpec, { kind: "shared-with" }>,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const owner = await w.user("owner");
  const row = await w.insert(p.table, {
    [p.owner.column]: await ownerValue(w, p.table, p.owner, owner),
  });
  const id = row[pk];
  const recordCol = p.shares.userColumn; // shares: table(record_column, user_column)
  const userCol = p.shares.otherColumn;
  const shared = await w.user("shared");
  await w.insert(p.shares.table, { [recordCol]: id, [userCol]: shared });
  const unshared = await w.user("unshared");
  const share = await w.insert(p.shares.table, { [recordCol]: id, [userCol]: unshared });
  if (p.revoked)
    await w.db.query(
      `update public."${p.shares.table}" set "${p.revoked}" = now() where "${w.pk(p.shares.table)}" = $1`,
      [share[w.pk(p.shares.table)]],
    );
  else
    await w.db.query(
      `delete from public."${p.shares.table}" where "${w.pk(p.shares.table)}" = $1`,
      [share[w.pk(p.shares.table)]],
    );
  const C = signedIn("someone it was un-shared with", unshared);
  const D = signedIn("a stranger", await w.user("stranger"));
  const s = singular(p.table);
  return [
    {
      says: `a visitor who isn't signed in could read a ${s}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
    {
      says: `someone a ${s} was shared with could still read it after it was un-shared`,
      visitor: false,
      held: async () => (await w.visible(C, p.table, [id])) === 0,
    },
    {
      says: `a signed-in user it was never shared with could read a ${s}`,
      visitor: false,
      held: async () => (await w.visible(D, p.table, [id])) === 0,
    },
    {
      says: `a signed-in user it was never shared with could delete a ${s}`,
      visitor: false,
      held: async () => (await w.remove(D, p.table, id)) === 0,
    },
  ];
}

async function appendOnly(
  w: World,
  p: Extract<PromiseSpec, { kind: "append-only" }>,
  profile: Profile,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const writer = await w.user("writer");
  const userCols = userColumns(w, p.table);
  const given: Row = {};
  for (const c of userCols
    .filter((c) => /author|created_by|writer|user_id|owner/.test(c))
    .slice(0, 1))
    given[c] = writer;
  const row = await w.insert(p.table, given);
  const id = row[pk];
  // The writer also holds every role, so any rule granting edits by role is tried too.
  for (const [role, m] of Object.entries(profile.roleMembership)) {
    if ("table" in m)
      await w
        .insert(m.table, { ...(m.where ?? {}), [m.userColumn]: writer })
        .catch(() => undefined);
    void role;
  }
  const W = signedIn("the person who wrote it", writer);
  const other = signedIn("another signed-in user", await w.user("other"));
  const members = await roleMembers(w, profile, "append");
  const change = changeableColumn(w, p.table, userCols);
  const s = singular(p.table);
  const cases: Case[] = [];
  for (const who of [W, other, VISITOR, ...members]) {
    const name =
      who === W
        ? `the person who wrote a ${s}`
        : who === VISITOR
          ? "a visitor who isn't signed in"
          : who.label;
    cases.push({
      says:
        who === W
          ? `the person who wrote a ${s} could still change it after it was written`
          : `${name} could still change a ${s} after it was written`,
      visitor: who === VISITOR,
      held: async () =>
        (await w.update(who, p.table, id, changeExpr(change.type, change.name))) === 0,
    });
    cases.push({
      says: `${name} could delete a ${s}`,
      visitor: who === VISITOR,
      held: async () => (await w.remove(who, p.table, id)) === 0,
    });
  }
  return cases;
}

async function ownFiles(w: World, p: Extract<PromiseSpec, { kind: "own-files" }>): Promise<Case[]> {
  const bucket = w.schema.buckets.find((b) => b.id === p.bucket);
  if (!bucket) throw new CantCheck(`there's no storage bucket "${p.bucket}"`);
  const a = await w.user("file-owner");
  const b = await w.user("other-user");
  const fileA = await w.insert(
    "objects",
    { bucket_id: p.bucket, name: `${a}/himaya-test.txt`, owner: a },
    0,
    "storage",
  );
  const B = signedIn("another signed-in user", b);
  const id = fileA.id;
  const cases: Case[] = [
    {
      says: `files in ${p.bucket} can be opened by anyone with the link (the bucket is public)`,
      visitor: true,
      held: () => Promise.resolve(!bucket.public),
    },
    {
      says: `a visitor who isn't signed in could open a user's file in ${p.bucket}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, "objects", [id], "storage")) === 0,
    },
    {
      says: `a signed-in user could open another user's file in ${p.bucket}`,
      visitor: false,
      held: async () => (await w.visible(B, "objects", [id], "storage")) === 0,
    },
    {
      says: `a signed-in user could replace another user's file in ${p.bucket}`,
      visitor: false,
      held: async () =>
        (await w.update(
          B,
          "objects",
          id,
          `"metadata" = '{"himaya":"changed"}'::jsonb`,
          [],
          "storage",
        )) === 0,
    },
    {
      says: `a signed-in user could delete another user's file in ${p.bucket}`,
      visitor: false,
      held: async () => (await w.remove(B, "objects", id, "storage")) === 0,
    },
    {
      says: `a signed-in user could upload into another user's folder in ${p.bucket}`,
      visitor: false,
      held: async () =>
        !(await w.canInsert(
          B,
          "objects",
          { bucket_id: p.bucket, name: `${a}/himaya-upload.txt`, owner: b },
          "storage",
        )),
    },
  ];
  return cases;
}

async function audience(w: World, p: Extract<PromiseSpec, { kind: "audience" }>): Promise<Case[]> {
  const pk = w.pk(p.table);
  const author = await w.user("author");
  const follower = await w.user("follower");
  const stranger = await w.user("stranger");
  if (p.followers)
    await w.insert(p.followers.table, {
      [p.followers.userColumn]: follower,
      [p.followers.otherColumn]: author,
    });
  const past = new Date(Date.now() - 86_400_000).toISOString();
  const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const mk = (value: string, when = past) =>
    w.insert(p.table, {
      [p.owner]: author,
      [p.visibility]: value,
      ...(p.publishAt ? { [p.publishAt]: when } : {}),
    });
  const F = signedIn("a follower", follower);
  const S = signedIn("a signed-in user who doesn't follow the author", stranger);
  const s = singular(p.table);
  const cases: Case[] = [];
  const restricted: { value: string; what: string; allowed: Principal[] }[] = [];
  if (p.values.followers)
    restricted.push({ value: p.values.followers, what: `a followers-only ${s}`, allowed: [F] });
  if (p.values.private)
    restricted.push({ value: p.values.private, what: `a private ${s}`, allowed: [] });
  if (p.values.draft) restricted.push({ value: p.values.draft, what: `a draft ${s}`, allowed: [] });
  for (const r of restricted) {
    const row = await mk(r.value);
    for (const who of [VISITOR, S, F].filter((x) => !r.allowed.includes(x))) {
      const name =
        who === VISITOR
          ? "a visitor who isn't signed in"
          : who === F
            ? "a follower"
            : "a signed-in user who doesn't follow the author";
      cases.push({
        says: `${name} could read ${r.what}`,
        visitor: who === VISITOR,
        held: async () => (await w.visible(who, p.table, [row[pk]])) === 0,
      });
    }
  }
  if (p.publishAt && p.values.public) {
    const row = await mk(p.values.public, future);
    for (const who of [VISITOR, S, F]) {
      cases.push({
        says: `${who === VISITOR ? "a visitor who isn't signed in" : who.label} could read a scheduled ${s} before its publish time`,
        visitor: who === VISITOR,
        held: async () => (await w.visible(who, p.table, [row[pk]])) === 0,
      });
    }
  }
  return cases;
}

async function hiddenColumns(
  w: World,
  p: Extract<PromiseSpec, { kind: "hidden-columns" }>,
  profile: Profile,
): Promise<Case[]> {
  const cases: Case[] = [];
  const watchers: Principal[] = [
    VISITOR,
    signedIn("a signed-in user with no role", await w.user("no-role")),
    ...(await roleMembers(w, profile, "hidden", p.visibleTo)),
  ];
  for (const { table, column } of p.columns) {
    if (!w.table(table).columns.some((c) => c.name === column))
      throw new CantCheck(`there's no column ${table}.${column}`);
    const row = await w.insert(table, {});
    const value = row[column];
    const pk = w.pk(table);
    const views = w.schema.views.filter(
      (v) =>
        new RegExp(`\\b${column}\\b`).test(v.definition) &&
        new RegExp(`\\b${table}\\b`).test(v.definition),
    );
    for (const who of watchers) {
      cases.push({
        says: `${who.label} could see ${words(table)}' ${words(column)}`,
        visitor: who === VISITOR,
        held: async () => {
          const r = await w.as(who, () =>
            w.db.query<Row>(`select "${column}" as v from public."${table}" where "${pk}" = $1`, [
              row[pk],
            ]),
          );
          return r === "refused" || !r.some((x) => x.v !== null && x.v !== undefined);
        },
      });
      for (const v of views) {
        cases.push({
          says: `${who.label} could see ${words(table)}' ${words(column)} through the ${v.name} view`,
          visitor: who === VISITOR,
          held: async () => {
            const r = await w.as(who, () => w.db.query<Row>(`select * from public."${v.name}"`));
            return r === "refused" || !r.some((x) => Object.values(x).some((val) => val === value));
          },
        });
      }
    }
  }
  return cases;
}

async function subscribersOnly(
  w: World,
  p: Extract<PromiseSpec, { kind: "subscribers-only" }>,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const creator = await w.user("creator");
  const row = await w.insert(p.table, {
    [p.owner]: creator,
    ...(p.premium ? { [p.premium]: true } : {}),
  });
  const id = row[pk];
  const ent = p.entitlement; // table(user_column, creator_column)
  const past = new Date(Date.now() - 86_400_000).toISOString();
  const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const sub = async (label: string, status: string | null, ends: string) => {
    const u = await w.user(label);
    if (status !== null)
      await w.insert(ent.table, {
        [ent.userColumn]: u,
        [ent.otherColumn]: creator,
        [p.status.column]: status,
        ...(p.endsAt ? { [p.endsAt]: ends } : {}),
      });
    return u;
  };
  const s = words(p.table);
  const cases: Case[] = [
    {
      says: `a visitor who isn't signed in could read premium ${s}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
  ];
  const expired = await sub("expired", p.status.expired ?? p.status.active, past);
  cases.push({
    says: `a subscriber whose subscription expired could still read premium ${s}`,
    visitor: false,
    held: async () => (await w.visible(signedIn("expired", expired), p.table, [id])) === 0,
  });
  if (p.status.cancelled) {
    const cancelled = await sub("cancelled", p.status.cancelled, future);
    cases.push({
      says: `a subscriber who cancelled could still read premium ${s}`,
      visitor: false,
      held: async () => (await w.visible(signedIn("cancelled", cancelled), p.table, [id])) === 0,
    });
  }
  const never = await sub("never", null, future);
  cases.push({
    says: `a signed-in user who never subscribed could read premium ${s}`,
    visitor: false,
    held: async () => (await w.visible(signedIn("never", never), p.table, [id])) === 0,
  });
  return cases;
}

async function blocks(w: World, p: Extract<PromiseSpec, { kind: "blocks" }>): Promise<Case[]> {
  const pk = w.pk(p.table);
  const a = await w.user("blocker");
  const b = await w.user("blocked");
  const row = await w.insert(p.table, { [p.owner]: a });
  await w.insert(p.blocks.table, { [p.blocks.userColumn]: a, [p.blocks.otherColumn]: b });
  const B = signedIn("someone who was blocked", b);
  const s = words(p.table);
  const cases: Case[] = [
    {
      says: `someone who was blocked could still see the blocker's ${s}`,
      visitor: false,
      held: async () => (await w.visible(B, p.table, [row[pk]])) === 0,
    },
  ];
  if (p.contact) {
    const contact = p.contact;
    const msg = await w.values(contact.table, {
      [contact.userColumn]: b,
      [contact.otherColumn]: a,
    });
    delete msg[w.pk(contact.table)];
    cases.push({
      says: `someone who was blocked could still message the person who blocked them`,
      visitor: false,
      held: async () => !(await w.canInsert(B, contact.table, msg)),
    });
  }
  return cases;
}

async function roleOnlyColumn(
  w: World,
  p: Extract<PromiseSpec, { kind: "role-only-column" }>,
  profile: Profile,
): Promise<Case[]> {
  const t = w.table(p.table);
  const col = t.columns.find((c) => c.name === p.column);
  if (!col) throw new CantCheck(`there's no column ${p.table}.${p.column}`);
  const pk = w.pk(p.table);
  const owner = await w.user("row-owner");
  // The row's owner: a column naming a user, or a primary key that is the user's ID (profiles).
  const ownerCol = userColumns(w, p.table)[0];
  const row = await w.insert(p.table, ownerCol ? { [ownerCol]: owner } : {});
  const id = row[pk];
  const O = signedIn("the row's owner", owner);
  const other = signedIn("another signed-in user", await w.user("other"));
  const members = await roleMembers(w, profile, "col", p.serverOnly ? [] : p.roles);
  const target = `${words(p.table)}.${words(p.column)}`;
  const cases: Case[] = [];
  for (const who of [O, other, VISITOR, ...members]) {
    const name =
      who === O ? "a user" : who === VISITOR ? "a visitor who isn't signed in" : who.label;
    cases.push({
      says:
        who === O ? `a user could change their own ${target}` : `${name} could change ${target}`,
      visitor: who === VISITOR,
      held: async () =>
        (await w.update(who, p.table, id, changeExpr(col.type.toLowerCase(), col.name))) === 0,
    });
  }
  // Setting the column on insert, as a user adding their own row.
  const fresh = await w.user("inserter");
  const ins = await w.values(p.table, {
    ...(ownerCol ? { [ownerCol]: fresh } : {}),
    ...(t.primaryKey[0] &&
    t.foreignKeys.some((f) => f.refTable === "users" && f.columns.includes(t.primaryKey[0] ?? ""))
      ? { [t.primaryKey[0]]: fresh }
      : {}),
  });
  const t2 = col.type.toLowerCase();
  ins[p.column] =
    t2 === "boolean"
      ? true
      : /^(integer|bigint|smallint|numeric)/.test(t2)
        ? 999
        : /^text|character/.test(t2)
          ? "himaya-set"
          : ins[p.column];
  if (!(t.primaryKey[0] && t.primaryKey[0] in ins && ins[t.primaryKey[0]] === fresh))
    delete ins[pk];
  cases.push({
    says: `a user could set ${target} when adding a row`,
    visitor: false,
    held: async () => !(await w.canInsert(signedIn("inserter", fresh), p.table, ins)),
  });
  return cases;
}

async function tenantIsolation(
  w: World,
  p: Extract<PromiseSpec, { kind: "tenant-isolation" }>,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const tenantCol = w.table(p.table).columns.find((c) => c.name === p.tenant);
  if (!tenantCol) throw new CantCheck(`there's no column ${p.table}.${p.tenant}`);
  const team1 = tenantCol.type === "uuid" ? randomUUID() : 1;
  const team2 = tenantCol.type === "uuid" ? randomUUID() : 2;
  const m1 = await w.user("team1-member");
  const m2 = await w.user("team2-member");
  await w.insert(p.members.table, { [p.members.userColumn]: m1, [p.members.otherColumn]: team1 });
  await w.insert(p.members.table, { [p.members.userColumn]: m2, [p.members.otherColumn]: team2 });
  const row = await w.insert(p.table, { [p.tenant]: team1 });
  const id = row[pk];
  const other = signedIn("a member of another team", m2);
  const change = changeableColumn(w, p.table, [p.tenant]);
  const s = words(p.table);
  return [
    {
      says: `a visitor who isn't signed in could read a team's ${s}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
    {
      says: `a member of another team could read a team's ${s}`,
      visitor: false,
      held: async () => (await w.visible(other, p.table, [id])) === 0,
    },
    {
      says: `a member of another team could change a team's ${s}`,
      visitor: false,
      held: async () =>
        (await w.update(other, p.table, id, changeExpr(change.type, change.name))) === 0,
    },
    {
      says: `a member of another team could delete a team's ${s}`,
      visitor: false,
      held: async () => (await w.remove(other, p.table, id)) === 0,
    },
  ];
}

async function publicReadAdminWrite(
  w: World,
  p: Extract<PromiseSpec, { kind: "public-read-admin-write" }>,
  profile: Profile,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const row = await w.insert(p.table, {});
  const id = row[pk];
  const user = signedIn("a signed-in user who isn't an admin", await w.user("not-admin"));
  const nonAdmins = [VISITOR, user, ...(await roleMembers(w, profile, "praw", ["admin"]))];
  const change = changeableColumn(w, p.table, []);
  const fresh = await w.values(p.table, {});
  delete fresh[pk];
  const s = words(p.table);
  const cases: Case[] = [];
  for (const who of nonAdmins) {
    cases.push({
      says: `${who.label} could change ${s}`,
      visitor: who === VISITOR,
      held: async () =>
        (await w.update(who, p.table, id, changeExpr(change.type, change.name))) === 0,
    });
    cases.push({
      says: `${who.label} could delete ${s}`,
      visitor: who === VISITOR,
      held: async () => (await w.remove(who, p.table, id)) === 0,
    });
    cases.push({
      says: `${who.label} could add ${s}`,
      visitor: who === VISITOR,
      held: async () => !(await w.canInsert(who, p.table, fresh)),
    });
  }
  return cases;
}

/** Runs one database promise's grid. Never leaves anything behind in the schema. */
export async function checkDatabasePromise(
  schema: Schema,
  profile: Profile,
  p: PromiseSpec,
): Promise<GridResult> {
  const w = new World(schema.db, schema, profile.seed);
  await w.begin();
  try {
    let cases: Case[];
    switch (p.kind) {
      case "own-rows":
        cases = await ownRows(w, p);
        break;
      case "parties-only":
        cases = await partiesOnly(w, p);
        break;
      case "shared-with":
        cases = await sharedWith(w, p);
        break;
      case "append-only":
        cases = await appendOnly(w, p, profile);
        break;
      case "own-files":
        cases = await ownFiles(w, p);
        break;
      case "audience":
        cases = await audience(w, p);
        break;
      case "hidden-columns":
        cases = await hiddenColumns(w, p, profile);
        break;
      case "subscribers-only":
        cases = await subscribersOnly(w, p);
        break;
      case "blocks":
        cases = await blocks(w, p);
        break;
      case "role-only-column":
        cases = await roleOnlyColumn(w, p, profile);
        break;
      case "tenant-isolation":
        cases = await tenantIsolation(w, p);
        break;
      case "public-read-admin-write":
        cases = await publicReadAdminWrite(w, p, profile);
        break;
      default:
        throw new CantCheck("not a database promise");
    }
    return await runCases(cases);
  } catch (e) {
    if (e instanceof CantCheck)
      return { status: "cant-check", cases: 0, reason: e.message, visitorCanBreak: false };
    return {
      status: "cant-check",
      cases: 0,
      reason: `Himaya couldn't set up the check (${e instanceof Error ? (e.message.split("\n")[0] ?? "") : "error"})`,
      visitorCanBreak: false,
    };
  } finally {
    await w.end();
  }
}
