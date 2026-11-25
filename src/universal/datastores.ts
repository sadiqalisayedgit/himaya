/** Where an app keeps its data, found from file names and manifests only. */
import type { ProjectFile, TextReader } from "../engine/files.js";
import type { Manifest } from "./manifests.js";

export type DataStoreKind =
  | "supabase-migrations"
  | "sql-files"
  | "prisma-schema"
  | "drizzle"
  | "django-migrations"
  | "rails-migrations"
  | "alembic-migrations"
  | "firebase-rules"
  | "sqlite"
  | "mongodb"
  | "sql-database"
  | "redis";

export type DataStore = { kind: DataStoreKind; paths: string[] };

export function findDataStores(
  files: readonly ProjectFile[],
  manifests: readonly Manifest[],
  read: TextReader,
): DataStore[] {
  const out: DataStore[] = [];
  const add = (kind: DataStoreKind, paths: string[]) => {
    if (paths.length) out.push({ kind, paths: paths.sort() });
  };
  const match = (re: RegExp) =>
    files.filter((f) => !f.gitignored && re.test(f.path)).map((f) => f.path);

  const supabase = match(/^supabase\/migrations\/[^/]+\.sql$/);
  add("supabase-migrations", supabase);
  add(
    "sql-files",
    match(/\.sql$/).filter(
      (p) => !supabase.includes(p) && !/^(public|static|dist|build|out)\//.test(p),
    ),
  );
  add("prisma-schema", match(/(^|\/)schema\.prisma$/));
  add("drizzle", match(/(^|\/)drizzle\.config\.(ts|js|mjs)$/));
  add("django-migrations", match(/(^|\/)migrations\/\d{4}_[^/]+\.py$/));
  add("rails-migrations", match(/^db\/(migrate\/[^/]+\.rb|schema\.rb)$/));
  add("alembic-migrations", match(/(^|\/)alembic\/versions\/[^/]+\.py$/));
  add("firebase-rules", match(/(^|\/)(firestore\.rules|storage\.rules|database\.rules\.json)$/));

  const sqliteUse = files
    .filter((f) => /\.(py|js|mjs|ts|go|rb)$/.test(f.path) && !f.gitignored)
    .filter((f) => /\bsqlite3\b|better-sqlite3|gorm\.io\/driver\/sqlite/.test(read(f) ?? ""))
    .map((f) => f.path);
  add("sqlite", [...sqliteUse, ...match(/\.(sqlite3?|db)$/)]);
  const mongo = manifests
    .filter((m) => m.dependencies.some((d) => /^(mongoose|mongodb|pymongo|motor)$/.test(d)))
    .map((m) => m.path);
  add("mongodb", mongo);
  const byDeps = (re: RegExp) =>
    manifests.filter((m) => m.dependencies.some((d) => re.test(d))).map((m) => m.path);
  add(
    "sql-database",
    byDeps(
      /^(pg|postgres|mysql2?|@prisma\/client|knex|sequelize|typeorm|psycopg2?(-binary)?|psycopg|sqlalchemy|asyncpg|github\.com\/(lib\/pq|jackc\/pgx[^/]*|go-sql-driver\/mysql)|gorm\.io\/gorm)$/,
    ),
  );
  add("redis", byDeps(/^(redis|ioredis|github\.com\/redis\/go-redis[^/]*)$/));
  return out;
}
