/**
 * CLI: copy everything from Sherlock's local database (PGlite) into an empty online Postgres
 * database (Neon), so the online Sherlock starts with your profiles, journals, papers and ideas.
 *
 * Usage (from web/, with the local app stopped):
 *   1. Put the Neon connection string in web/.env.local as TARGET_DATABASE_URL=...
 *   2. npx tsx --env-file=.env.local scripts/copy-to-postgres.ts
 *   3. Remove TARGET_DATABASE_URL from .env.local again.
 * The target must be empty; nothing online is ever overwritten.
 */
import path from "node:path";
import { loadEnv } from "../src/lib/config/env";
import { closeClient, createDb, createPgDb } from "../src/lib/db/client";
import { copyAll } from "../src/lib/db/copy";

/** Host of a connection string, for the log (never the user name or password). */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "(unreadable connection string)";
  }
}

/** Open both databases, copy, print the row counts. */
async function main() {
  const target = process.env.TARGET_DATABASE_URL?.trim();
  if (!target) throw new Error("Set TARGET_DATABASE_URL in web/.env.local to the Neon connection string first.");
  const env = loadEnv();
  const local = await createDb(path.resolve(process.cwd(), env.PGLITE_DIR));
  console.log(`Copying the local database to ${hostOf(target)} …`);
  const online = await createPgDb(target);
  try {
    const report = await copyAll(local, online);
    for (const r of report) console.log(`${r.table.padEnd(22)} ${r.rows}`);
    console.log("Done. Remove TARGET_DATABASE_URL from .env.local now.");
  } finally {
    await closeClient(online);
    await closeClient(local);
  }
}

main().catch((e) => {
  // Never print the connection string: only the message.
  console.error(e instanceof Error ? e.message : "Copy failed.");
  process.exitCode = 1;
});
