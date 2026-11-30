/**
 * Database promise grids (docs/PROMISES.md): every role × action the promise covers, tried in
 * PGlite on generated rows, each case rolled back. "Kept" means every case held in Himaya's model
 * of the app (the migrations on this branch), never that the app is secure.
 *
 * Two kinds of case: a *forbidden* case must be refused, and a *legitimate-use* case must work
 * (the owner reads their own row). If legitimate use fails, the grid can't tell a working rule from
 * one that refuses everything for an unrelated reason, so the promise is "Can't check", never "Kept".
 */
import { randomUUID } from "node:crypto";
import type { FunctionInfo, Schema } from "../engine/schema.js";
import type { Profile, RoleMembership } from "../engine/profile.js";
import type { ColumnPath, PromiseSpec } from "./schema.js";
import { CantCheck, VISITOR, World, q, signedIn, type Principal, type Row } from "./world.js";

export type GridResult = {
  status: "kept" | "broken" | "cant-check";
  cases: number;
  firstFailure?: string;
  reason?: string;
  /** Someone who isn't signed in can break it (for ranking: public exposure). */
  visitorCanBreak: boolean;
};

type Case = { says: string; visitor: boolean; held: () => Promise<boolean>; legit?: boolean };

const words = (s: string) => s.replace(/_/g, " ");
const singular = (s: string) => words(s).replace(/ies$/, "y").replace(/s$/, "");
const roleWord = (col: string) => words(col.replace(/_id$/, ""));
const article = (w: string) => (/^[aeiou]/i.test(w) ? "an" : "a");
const nameOf = (who: Principal) => (who === VISITOR ? "a visitor who isn't signed in" : who.label);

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
  for (const c of cases.filter((x) => x.legit)) {
    if (await c.held()) continue;
    return {
      status: "cant-check",
      cases: 0,
      reason: `${c.says.replace(/^./, (x) => x.toUpperCase())}, so Himaya can't tell whether the rule works. Check role_membership in himaya.md and the table's grants.`,
      visitorCanBreak: false,
    };
  }
  const forbidden = cases.filter((x) => !x.legit);
  let firstFailure: string | undefined;
  let visitorCanBreak = false;
  for (const c of forbidden) {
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

/** A legitimate-use case: `who` must be able to see the row. */
const canSee = (w: World, who: Principal, table: string, id: unknown, says: string): Case => ({
  says,
  visitor: false,
  legit: true,
  held: async () => (await w.visible(who, table, [id])) === 1,
});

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
  const change = await w.changeFor(p.table, id, [p.owner.column]);
  const newRow = await w.values(p.table, { [p.owner.column]: ownerA });
  delete newRow[pk];
  const t = words(p.table);
  return [
    canSee(w, A, p.table, id, `a user couldn't read their own ${t}`),
    {
      says: `a visitor who isn't signed in could read a user's ${t}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
    {
      says: `a visitor who isn't signed in could change a user's ${t}`,
      visitor: true,
      held: async () => (await w.update(VISITOR, p.table, id, change.sql, change.params)) === 0,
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
      held: async () => (await w.update(B, p.table, id, change.sql, change.params)) === 0,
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
        (await w.update(A, p.table, id, `${q(p.owner.column)} = $1`, [ownerB])) === 0,
    },
  ];
}

async function partiesOnly(
  w: World,
  p: Extract<PromiseSpec, { kind: "parties-only" }>,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  const row: Row = {};
  const parties: Principal[] = [];
  for (const [i, path] of p.parties.entries()) {
    const u = await w.user(`party-${i}`);
    parties.push(signedIn(`${article(roleWord(path.column))} ${roleWord(path.column)}`, u));
    row[path.column] = await ownerValue(w, p.table, path, u);
  }
  // A second row with its own parties: the same kinds of people, on someone else's row.
  const others: { path: ColumnPath; user: string }[] = [];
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
  const change = await w.changeFor(
    p.table,
    id,
    p.parties.map((x) => x.column),
  );
  const cases: Case[] = parties.map((who) =>
    canSee(w, who, p.table, id, `${who.label} named on a ${singular(p.table)} couldn't read it`),
  );
  cases.push(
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
      held: async () => (await w.update(outsider, p.table, id, change.sql, change.params)) === 0,
    },
    {
      says: `a signed-in user who isn't on a ${singular(p.table)} could delete it`,
      visitor: false,
      held: async () => (await w.remove(outsider, p.table, id)) === 0,
    },
  );
  for (const o of others) {
    const role = roleWord(o.path.column);
    const who = signedIn(`${article(role)} ${role} on another row`, o.user);
    const says =
      role === first
        ? `${article(role)} ${role} could read another ${role}'s ${t}`
        : `${article(role)} ${role} could read the ${t} of ${article(first)} ${first} who isn't theirs`;
    cases.push(
      {
        says,
        visitor: false,
        held: async () => (await w.visible(who, p.table, [id])) === 0,
      },
      {
        says: says.replace("could read", "could change"),
        visitor: false,
        held: async () => (await w.update(who, p.table, id, change.sql, change.params)) === 0,
      },
      {
        says: says.replace("could read", "could delete"),
        visitor: false,
        held: async () => (await w.remove(who, p.table, id)) === 0,
      },
    );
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
  const sharesPk = w.pk(p.shares.table);
  const shared = await w.user("shared");
  await w.insert(p.shares.table, { [recordCol]: id, [userCol]: shared });
  const unshared = await w.user("unshared");
  const share = await w.insert(p.shares.table, { [recordCol]: id, [userCol]: unshared });
  if (p.revoked)
    await w.db.query(
      `update public.${q(p.shares.table)} set ${q(p.revoked)} = now() where ${q(sharesPk)} = $1`,
      [share[sharesPk]],
    );
  else
    await w.db.query(`DELETE FROM public.${q(p.shares.table)} WHERE ${q(sharesPk)} = $1`, [
      share[sharesPk],
    ]);
  const O = signedIn("the owner", owner);
  const S = signedIn("someone it was shared with", shared);
  const C = signedIn("someone it was un-shared with", unshared);
  const D = signedIn("a stranger", await w.user("stranger"));
  const change = await w.changeFor(p.table, id, [p.owner.column]);
  const s = singular(p.table);
  return [
    canSee(w, O, p.table, id, `the owner of a ${s} couldn't read it`),
    canSee(w, S, p.table, id, `someone a ${s} was shared with couldn't read it`),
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
      says: `a signed-in user it was never shared with could change a ${s}`,
      visitor: false,
      held: async () => (await w.update(D, p.table, id, change.sql, change.params)) === 0,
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
  for (const m of Object.values(profile.roleMembership))
    if ("table" in m) await w.tryInsert(m.table, { ...(m.where ?? {}), [m.userColumn]: writer });
  const W = signedIn("the person who wrote it", writer);
  const other = signedIn("another signed-in user", await w.user("other"));
  const members = await roleMembers(w, profile, "append");
  const change = await w.changeFor(p.table, id, userCols);
  const s = singular(p.table);
  const cases: Case[] = [];
  for (const who of [W, other, VISITOR, ...members]) {
    const name = who === W ? `the person who wrote a ${s}` : nameOf(who);
    cases.push({
      says:
        who === W
          ? `the person who wrote a ${s} could still change it after it was written`
          : `${name} could still change a ${s} after it was written`,
      visitor: who === VISITOR,
      held: async () => (await w.update(who, p.table, id, change.sql, change.params)) === 0,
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
  const A = signedIn("the file's owner", a);
  const B = signedIn("another signed-in user", b);
  const id = fileA.id;
  const upload = (who: Principal, owner: string) =>
    w.canInsert(
      who,
      "objects",
      { bucket_id: p.bucket, name: `${a}/himaya-upload-${randomUUID()}.txt`, owner },
      "storage",
    );
  return [
    {
      says: `the owner of a file in ${p.bucket} couldn't open it`,
      visitor: false,
      legit: true,
      held: async () => (await w.visible(A, "objects", [id], "storage")) === 1,
    },
    {
      says: `files in ${p.bucket} can be opened by anyone with the link (the bucket is public)`,
      visitor: true,
      held: () => Promise.resolve(!bucket.public),
    },
    {
      says: `a visitor who isn't signed in could open or list a user's files in ${p.bucket}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, "objects", [id], "storage")) === 0,
    },
    {
      says: `a visitor who isn't signed in could upload into a user's folder in ${p.bucket}`,
      visitor: true,
      held: async () => !(await upload(VISITOR, a)),
    },
    {
      says: `a signed-in user could open or list another user's files in ${p.bucket}`,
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
      held: async () => !(await upload(B, b)),
    },
  ];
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
  const A = signedIn("the author", author);
  const F = signedIn("a follower", follower);
  const S = signedIn("a signed-in user who doesn't follow the author", stranger);
  const s = singular(p.table);
  const cases: Case[] = [];
  if (p.values.public) {
    const row = await mk(p.values.public);
    cases.push({
      says: `a visitor couldn't read a public ${s}`,
      visitor: false,
      legit: true,
      held: async () => (await w.visible(VISITOR, p.table, [row[pk]])) === 1,
    });
  }
  const restricted: { value: string; what: string; allowed: Principal[] }[] = [];
  if (p.values.followers)
    restricted.push({ value: p.values.followers, what: `a followers-only ${s}`, allowed: [F] });
  if (p.values.private)
    restricted.push({ value: p.values.private, what: `a private ${s}`, allowed: [] });
  if (p.values.draft) restricted.push({ value: p.values.draft, what: `a draft ${s}`, allowed: [] });
  for (const r of restricted) {
    const row = await mk(r.value);
    cases.push(
      canSee(w, A, p.table, row[pk], `the author couldn't read their own ${r.what.slice(2)}`),
    );
    for (const who of r.allowed)
      cases.push(canSee(w, who, p.table, row[pk], `${who.label} couldn't read ${r.what}`));
    for (const who of [VISITOR, S, F].filter((x) => !r.allowed.includes(x))) {
      cases.push({
        says: `${nameOf(who)} could read ${r.what}`,
        visitor: who === VISITOR,
        held: async () => (await w.visible(who, p.table, [row[pk]])) === 0,
      });
    }
  }
  if (p.publishAt) {
    // Scheduled rows, for every value that someone other than the author may normally read.
    const scheduled: { value: string; what: string; readers: Principal[] }[] = [];
    if (p.values.public)
      scheduled.push({
        value: p.values.public,
        what: `a scheduled ${s}`,
        readers: [VISITOR, S, F],
      });
    if (p.values.followers)
      scheduled.push({
        value: p.values.followers,
        what: `a scheduled followers-only ${s}`,
        readers: [F],
      });
    for (const sc of scheduled) {
      const row = await mk(sc.value, future);
      for (const who of sc.readers)
        cases.push({
          says: `${nameOf(who)} could read ${sc.what} before its publish time`,
          visitor: who === VISITOR,
          held: async () => (await w.visible(who, p.table, [row[pk]])) === 0,
        });
    }
  }
  return cases;
}

/** Zero-argument functions whose body reads `table.column` (others need arguments Himaya can't guess). */
function readingFunctions(w: World, table: string, column: string): FunctionInfo[] {
  return w.schema.functions.filter(
    (f) =>
      f.schema === "public" &&
      f.args.trim() === "" &&
      !/^(trigger|void|event_trigger)$/i.test(f.returns) &&
      new RegExp(`\\b${table}\\b`).test(f.source) &&
      new RegExp(`\\b${column}\\b`).test(f.source),
  );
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
    const t = w.table(table);
    const col = t.columns.find((c) => c.name === column);
    if (!col) throw new CantCheck(`there's no column ${table}.${column}`);
    // A distinctive value, so it can be recognised wherever it shows up.
    const value = w.distinctValue(t, col);
    const marker = String(value).slice(0, 10) === "1971-02-03" ? "1971-02-03" : String(value);
    const row = await w.insert(table, { [column]: value });
    const pk = w.pk(table);
    // Related rows (one level), so views and functions that join through this row have data.
    for (const child of w.schema.tables.filter((x) => x.schema === "public")) {
      const fk = child.foreignKeys.find((f) => f.refTable === table && f.refSchema === "public");
      if (fk?.columns[0])
        await w.tryInsert(child.name, { [fk.columns[0]]: row[fk.refColumns[0] ?? pk] });
    }
    const views = w.schema.views.filter(
      (v) =>
        v.schema === "public" &&
        new RegExp(`\\b${column}\\b`).test(v.definition) &&
        new RegExp(`\\b${table}\\b`).test(v.definition),
    );
    const fns = readingFunctions(w, table, column);
    const shows = async (who: Principal, sql: string, params: unknown[] = []): Promise<boolean> => {
      const r = await w.as(who, () => w.db.query<{ v: unknown }>(sql, params));
      return r !== "refused" && r.some((x) => typeof x.v === "string" && x.v.includes(marker));
    };
    for (const who of watchers) {
      cases.push({
        says: `${nameOf(who)} could see ${words(table)}' ${words(column)}`,
        visitor: who === VISITOR,
        held: async () =>
          !(await shows(
            who,
            `select ${q(column)}::text as v from public.${q(table)} where ${q(pk)} = $1`,
            [row[pk]],
          )),
      });
      for (const v of views)
        cases.push({
          says: `${nameOf(who)} could see ${words(table)}' ${words(column)} through the ${v.name} view`,
          visitor: who === VISITOR,
          held: async () => !(await shows(who, `select t::text as v from public.${q(v.name)} t`)),
        });
      for (const f of fns)
        if (who === VISITOR ? f.executableBy.anon : f.executableBy.authenticated)
          cases.push({
            says: `${nameOf(who)} could see ${words(table)}' ${words(column)} through the ${f.name} function`,
            visitor: who === VISITOR,
            held: async () =>
              !(await shows(who, `select t::text as v from public.${q(f.name)}() t`)),
          });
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
  const active = await sub("active", p.status.active, future);
  const cases: Case[] = [
    canSee(
      w,
      signedIn("an active subscriber", active),
      p.table,
      id,
      `an active subscriber couldn't read premium ${s}`,
    ),
    {
      says: `a visitor who isn't signed in could read premium ${s}`,
      visitor: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 0,
    },
  ];
  // An expired subscription is either its own status value, or an active one whose end has passed.
  if (p.status.expired || p.endsAt) {
    const expired = await sub("expired", p.status.expired ?? p.status.active, past);
    cases.push({
      says: `a subscriber whose subscription expired could still read premium ${s}`,
      visitor: false,
      held: async () => (await w.visible(signedIn("expired", expired), p.table, [id])) === 0,
    });
  }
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
  const A = signedIn("the person who blocked someone", a);
  const B = signedIn("someone who was blocked", b);
  const s = words(p.table);
  const cases: Case[] = [
    canSee(w, A, p.table, row[pk], `someone who blocked another user couldn't see their own ${s}`),
    {
      says: `someone who was blocked could still see the blocker's ${s}`,
      visitor: false,
      held: async () => (await w.visible(B, p.table, [row[pk]])) === 0,
    },
  ];
  if (p.contact) {
    const contact = p.contact; // table(sender, recipient)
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

/** Functions that update `table.column`, with arguments Himaya can fill, or null when it can't. */
function updatingFunctions(w: World, table: string, column: string): FunctionInfo[] {
  return w.schema.functions.filter(
    (f) =>
      f.schema === "public" &&
      new RegExp(`\\bupdate\\s+(public\\.)?"?${table}"?\\b[\\s\\S]*\\b${column}\\b`, "i").test(
        f.source,
      ),
  );
}

/** Arguments for a function call: the row's ID or owner for uuid, plausible values otherwise. */
function fillArgs(args: string, ids: readonly unknown[]): unknown[] | null {
  if (!args.trim()) return [];
  const out: unknown[] = [];
  let uuidIndex = 0;
  for (const part of args.split(",")) {
    const type = part
      .trim()
      .replace(/\s+DEFAULT\s+[\s\S]*$/i, "")
      .split(/\s+/)
      .slice(1)
      .join(" ")
      .toLowerCase();
    if (type === "uuid") out.push(ids[uuidIndex++ % ids.length]);
    else if (type === "boolean") out.push(true);
    else if (/^(integer|bigint|smallint|numeric)/.test(type)) out.push(999);
    else if (/^(text|character varying)/.test(type)) out.push("himaya-set");
    else return null;
  }
  return out;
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
  const change = await w.changeClause(t, col);
  const read = async () =>
    JSON.stringify(
      (
        await w.db.query<Row>(
          `select ${q(p.column)} as v from public.${q(p.table)} where ${q(pk)} = $1`,
          [id],
        )
      )[0]?.v ?? null,
    );
  const cases: Case[] = [];
  for (const who of [O, other, VISITOR, ...members]) {
    cases.push({
      says:
        who === O
          ? `a user could change their own ${target}`
          : `${nameOf(who)} could change ${target}`,
      visitor: who === VISITOR,
      held: async () => (await w.update(who, p.table, id, change.sql, change.params)) === 0,
    });
    // Updatable views over the table that expose the column and its key.
    for (const v of w.schema.views.filter(
      (x) =>
        x.schema === "public" &&
        !x.materialized &&
        new RegExp(`\\b${p.table}\\b`).test(x.definition) &&
        new RegExp(`\\b${p.column}\\b`).test(x.definition) &&
        new RegExp(`\\b${pk}\\b`).test(x.definition),
    ))
      cases.push({
        says: `${who === O ? "a user" : nameOf(who)} could change ${target} through the ${v.name} view`,
        visitor: who === VISITOR,
        held: async () => {
          const r = await w.as(who, () =>
            w.db.query(
              `update public.${q(v.name)} set ${change.sql} where ${q(pk)} = $${change.params.length + 1} returning 1`,
              [...change.params, id],
            ),
          );
          return r === "refused" || r.length === 0;
        },
      });
    for (const f of updatingFunctions(w, p.table, p.column)) {
      if (!(who === VISITOR ? f.executableBy.anon : f.executableBy.authenticated)) continue;
      const args = fillArgs(f.args, [id, owner]);
      if (args === null)
        throw new CantCheck(
          `the ${f.name} function can change ${target}, and Himaya can't make up its arguments`,
        );
      cases.push({
        says: `${who === O ? "a user" : nameOf(who)} could change ${target} through the ${f.name} function`,
        visitor: who === VISITOR,
        held: async () => {
          await w.db.exec("savepoint himaya_fn");
          try {
            const before = await read();
            const r = await w.as(who, async () => {
              await w.db.query(
                `select public.${q(f.name)}(${args.map((_, i) => `$${i + 1}`).join(", ")})`,
                args,
              );
              // Read back inside the user's savepoint, as the owner, before it's rolled back.
              await w.db.exec("reset role");
              return read();
            });
            return r === "refused" || r === before;
          } finally {
            await w.db.exec("rollback to savepoint himaya_fn");
          }
        },
      });
    }
  }
  // Setting the column on insert, as a user adding their own row.
  const fresh = await w.user("inserter");
  const ownKey =
    t.primaryKey[0] &&
    t.foreignKeys.some((f) => f.refTable === "users" && f.columns.includes(t.primaryKey[0] ?? ""));
  const ins = await w.values(p.table, {
    ...(ownerCol ? { [ownerCol]: fresh } : {}),
    ...(ownKey && t.primaryKey[0] ? { [t.primaryKey[0]]: fresh } : {}),
  });
  ins[p.column] = w.distinctValue(t, col);
  if (!ownKey) delete ins[pk];
  cases.push({
    says: `a user could set ${target} when adding a row`,
    visitor: false,
    held: async () => !(await w.canInsert(signedIn("inserter", fresh), p.table, ins)),
  });
  return cases;
}

/** A team value for a tenant column: a parent row's key when it references a table. */
async function teamValue(w: World, table: string, column: string, n: number): Promise<unknown> {
  const t = w.table(table);
  const fk = t.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === column);
  if (fk) {
    const parent = await w.insert(fk.refTable, {}, 0, fk.refSchema);
    return parent[fk.refColumns[0] ?? "id"];
  }
  const col = t.columns.find((c) => c.name === column);
  if (!col) throw new CantCheck(`there's no column ${table}.${column}`);
  return col.type === "uuid"
    ? randomUUID()
    : /^(text|character)/.test(col.type)
      ? `team-${n}`
      : 900 + n;
}

async function tenantIsolation(
  w: World,
  p: Extract<PromiseSpec, { kind: "tenant-isolation" }>,
): Promise<Case[]> {
  const pk = w.pk(p.table);
  // The membership table's team column usually references the same teams table.
  const team1 = await teamValue(w, p.members.table, p.members.otherColumn, 1);
  const team2 = await teamValue(w, p.members.table, p.members.otherColumn, 2);
  const member = async (label: string, team: unknown) => {
    const u = await w.user(label);
    await w.insert(p.members.table, { [p.members.userColumn]: u, [p.members.otherColumn]: team });
    return u;
  };
  const a1 = await member("team1-member-a", team1);
  const a2 = await member("team1-member-b", team1);
  const b1 = await member("team2-member-a", team2);
  await member("team2-member-b", team2);
  const row = await w.insert(p.table, { [p.tenant]: team1 });
  const id = row[pk];
  const mate = signedIn("a member of the same team", a2);
  const other = signedIn("a member of another team", b1);
  const change = await w.changeFor(p.table, id, [p.tenant]);
  const intruding = await w.values(p.table, { [p.tenant]: team1 });
  delete intruding[pk];
  const s = words(p.table);
  return [
    canSee(
      w,
      signedIn("a team member", a1),
      p.table,
      id,
      `a team member couldn't read their team's ${s}`,
    ),
    canSee(w, mate, p.table, id, `a member of the same team couldn't read the team's ${s}`),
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
      held: async () => (await w.update(other, p.table, id, change.sql, change.params)) === 0,
    },
    {
      says: `a member of another team could delete a team's ${s}`,
      visitor: false,
      held: async () => (await w.remove(other, p.table, id)) === 0,
    },
    {
      says: `a member of another team could add ${s} to a team they're not in`,
      visitor: false,
      held: async () => !(await w.canInsert(other, p.table, intruding)),
    },
    {
      says: `a team member could move a ${singular(p.table)} into another team`,
      visitor: false,
      held: async () =>
        (await w.update(signedIn("a team member", a1), p.table, id, `${q(p.tenant)} = $1`, [
          team2,
        ])) === 0,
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
  const change = await w.changeFor(p.table, id, []);
  const fresh = await w.values(p.table, {});
  delete fresh[pk];
  const s = words(p.table);
  const cases: Case[] = [
    {
      says: `a visitor couldn't read ${s}`,
      visitor: false,
      legit: true,
      held: async () => (await w.visible(VISITOR, p.table, [id])) === 1,
    },
  ];
  for (const who of nonAdmins) {
    cases.push({
      says: `${nameOf(who)} could change ${s}`,
      visitor: who === VISITOR,
      held: async () => (await w.update(who, p.table, id, change.sql, change.params)) === 0,
    });
    cases.push({
      says: `${nameOf(who)} could delete ${s}`,
      visitor: who === VISITOR,
      held: async () => (await w.remove(who, p.table, id)) === 0,
    });
    cases.push({
      says: `${nameOf(who)} could add ${s}`,
      visitor: who === VISITOR,
      held: async () => !(await w.canInsert(who, p.table, fresh)),
    });
  }
  return cases;
}

/** The grid's cases for a promise: who tries what, and whether it should be refused. */
async function buildCases(w: World, profile: Profile, p: PromiseSpec): Promise<Case[]> {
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
    const cases = await buildCases(w, profile, p);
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

export type PromiseCase = { says: string; legit: boolean; held: boolean | null; detail?: string };

/**
 * Every case of a database promise's grid, each run on its own (M9 promise proofs): what a proof
 * file names. An empty list means the grid couldn't be set up here.
 */
export async function promiseCases(
  schema: Schema,
  profile: Profile,
  p: PromiseSpec,
): Promise<PromiseCase[]> {
  const w = new World(schema.db, schema, profile.seed);
  await w.begin();
  try {
    let cases: Case[];
    try {
      cases = await buildCases(w, profile, p);
    } catch (e) {
      if (e instanceof CantCheck) return [];
      throw e;
    }
    const out: PromiseCase[] = [];
    for (const c of cases)
      try {
        out.push({ says: c.says, legit: c.legit === true, held: await c.held() });
      } catch (e) {
        out.push({
          says: c.says,
          legit: c.legit === true,
          held: null,
          detail: e instanceof Error ? (e.message.split("\n")[0] ?? "") : "couldn't run",
        });
      }
    return out;
  } finally {
    await w.end();
  }
}
