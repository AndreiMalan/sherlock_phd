import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { loadEnv } from "@/lib/config/env";
import { acquireDataDirLock } from "./lock";
import * as schema from "./schema";

/** Drizzle database handle with Sherlock's schema; `$client` is the underlying PGlite instance. */
export type Db = PgliteDatabase<typeof schema> & { $client: PGlite };

const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

/**
 * Create a database and apply migrations.
 * @param dataDir directory for persistent storage; omit for an in-memory DB (tests).
 */
export async function createDb(dataDir?: string): Promise<Db> {
  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    acquireDataDirLock(dataDir);
  }
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

const globalForDb = globalThis as unknown as { sherlockDb?: Promise<Db> };

/**
 * Process-wide database singleton (survives Next.js hot reload).
 * A failed open is not cached, so the next call retries (e.g. after the other
 * process holding the lock has closed).
 */
export function getDb(): Promise<Db> {
  if (!globalForDb.sherlockDb) {
    const env = loadEnv();
    // Runtime data directory; the bundler must not trace or ship it.
    const dataDir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.PGLITE_DIR);
    globalForDb.sherlockDb = createDb(dataDir).catch((error: unknown) => {
      globalForDb.sherlockDb = undefined;
      throw error;
    });
  }
  return globalForDb.sherlockDb;
}

/**
 * Cleanly close the singleton database. CLI scripts must call this before
 * finishing: an open PGlite instance keeps Node's event loop alive.
 */
export async function closeDb(): Promise<void> {
  const pending = globalForDb.sherlockDb;
  if (!pending) return;
  globalForDb.sherlockDb = undefined;
  const db = await pending;
  await db.$client.close();
}
