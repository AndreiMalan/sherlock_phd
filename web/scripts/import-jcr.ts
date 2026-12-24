/**
 * CLI: import the user's JCR xlsx into the local database.
 * Usage (from web/): npx tsx scripts/import-jcr.ts
 */
import { loadEnv, resolveDataPath } from "../src/lib/config/env";
import { closeDb, getDb } from "../src/lib/db/client";
import { importJcr } from "../src/lib/jcr/import";
import { lookupJournalByIssn } from "../src/lib/jcr/lookup";

/** Import the JCR file and print a sample lookup (Computers, Environment and Urban Systems). */
async function main() {
  const env = loadEnv();
  const db = await getDb();
  const started = Date.now();
  const result = await importJcr(db, resolveDataPath(env, env.JCR_XLSX_PATH));
  console.log({ ...result, seconds: (Date.now() - started) / 1000, peakRssMb: Math.round(process.memoryUsage().rss / 1e6) });
  console.log(await lookupJournalByIssn(db, ["0198-9715"]));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeDb);
