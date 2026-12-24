import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { isHosted, loadEnv } from "@/lib/config/env";
import { DB_LIMITS } from "@/lib/config/db";
import { acquireDataDirLock } from "./lock";
import * as schema from "./schema";

/**
 * Drizzle database handle with Sherlock's schema: PGlite on the computer, Postgres (Neon) online.
 * `$client` is the underlying PGlite instance or pg Pool; code outside this file should not need it.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema> & { $client: PGlite | pg.Pool };

const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

/**
 * Create a PGlite database and apply migrations.
 * @param dataDir directory for persistent storage; omit for an in-memory DB (tests).
 */
export async function createDb(dataDir?: string): Promise<Db> {
  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    acquireDataDirLock(dataDir);
  }
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS_DIR });
  return db as unknown as Db;
}

/**
 * Connect to a Postgres server (Neon online) and apply migrations. Several functions may start at
 * once, so migrations run under a Postgres advisory lock on one dedicated connection.
 */
export async function createPgDb(connectionString: string): Promise<Db> {
  const lockClient = new pg.Client({ connectionString });
  await lockClient.connect();
  try {
    await lockClient.query("select pg_advisory_lock($1)", [DB_LIMITS.migrationLockKey]);
    await migratePg(drizzlePg(lockClient, { schema }), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await lockClient.query("select pg_advisory_unlock($1)", [DB_LIMITS.migrationLockKey]).catch(() => undefined);
    await lockClient.end();
  }
  const pool = new pg.Pool({ connectionString, max: DB_LIMITS.poolMax, idleTimeoutMillis: DB_LIMITS.idleTimeoutMs });
  return drizzlePg(pool, { schema }) as unknown as Db;
}

/** Close a database created by createDb or createPgDb. */
export async function closeClient(db: Db): Promise<void> {
  const client = db.$client;
  if (client instanceof PGlite) await client.close();
  else await client.end();
}

const globalForDb = globalThis as unknown as { sherlockDb?: Promise<Db> };

/**
 * Process-wide database singleton (survives Next.js hot reload): Postgres when DATABASE_URL is set,
 * else PGlite in PGLITE_DIR. A failed open is not cached, so the next call retries (e.g. after the
 * other process holding the PGlite lock has closed).
 */
export function getDb(): Promise<Db> {
  if (!globalForDb.sherlockDb) {
    const env = loadEnv();
    if (!env.DATABASE_URL && isHosted(env)) {
      return Promise.reject(new Error("DATABASE_URL is not set. Online, Sherlock needs a Postgres database (README → Deploy)."));
    }
    // Runtime data directory; the bundler must not trace or ship it.
    const open = env.DATABASE_URL
      ? createPgDb(env.DATABASE_URL)
      : createDb(path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.PGLITE_DIR));
    globalForDb.sherlockDb = open.catch((error: unknown) => {
      globalForDb.sherlockDb = undefined;
      throw error;
    });
  }
  return globalForDb.sherlockDb;
}

/**
 * Cleanly close the singleton database. CLI scripts must call this before finishing: an open
 * PGlite instance or pg pool keeps Node's event loop alive.
 */
export async function closeDb(): Promise<void> {
  const pending = globalForDb.sherlockDb;
  if (!pending) return;
  globalForDb.sherlockDb = undefined;
  await closeClient(await pending);
}
