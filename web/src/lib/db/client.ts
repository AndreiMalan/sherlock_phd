import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { loadEnv } from "@/lib/config/env";
import * as schema from "./schema";

/** Drizzle database handle with Sherlock's schema. */
export type Db = PgliteDatabase<typeof schema>;

const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

/**
 * Create a database and apply migrations.
 * @param dataDir directory for persistent storage; omit for an in-memory DB (tests).
 */
export async function createDb(dataDir?: string): Promise<Db> {
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

const globalForDb = globalThis as unknown as { sherlockDb?: Promise<Db> };

/** Process-wide database singleton (survives Next.js hot reload). */
export function getDb(): Promise<Db> {
  if (!globalForDb.sherlockDb) {
    const env = loadEnv();
    // Runtime data directory; the bundler must not trace or ship it.
    globalForDb.sherlockDb = createDb(path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.PGLITE_DIR));
  }
  return globalForDb.sherlockDb;
}
