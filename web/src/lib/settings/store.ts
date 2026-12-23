import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { settings } from "@/lib/db/schema";

/** Read a JSON setting, or `fallback` when it has never been set. */
export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const rows = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  return rows.length ? (rows[0].value as T) : fallback;
}

/** Create or replace a JSON setting. */
export async function setSetting<T>(db: Db, key: string, value: T): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value: value as object })
    .onConflictDoUpdate({ target: settings.key, set: { value: value as object, updatedAt: new Date() } });
}
