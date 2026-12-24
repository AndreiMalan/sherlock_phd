/**
 * CLI: get full texts and run the Reader for the top K papers of an existing run (a small live
 * check of Phase 4 without re-running the search). Prints the worst-case estimate first.
 * Usage (from web/):
 *   npx tsx --env-file=.env.local scripts/read-top.ts [--run=<runId>] [--count=2]
 * Live mode calls Claude (Reader, Opus) and spends from the budget.
 */
import { eq } from "drizzle-orm";
import { budgetSummary, runSpendUsd } from "../src/lib/budget/budget";
import { READER } from "../src/lib/config/run";
import { loadEnv } from "../src/lib/config/env";
import { closeDb, getDb } from "../src/lib/db/client";
import { runs } from "../src/lib/db/schema";
import { fulltextFile } from "../src/lib/fulltext/store";
import type { ThemeProfile } from "../src/lib/profile/schema";
import { buildReaderSystem, estimateReadUsd } from "../src/lib/reader/reader";
import { getAnalysis } from "../src/lib/reader/store";
import { stepFetch, stepRead } from "../src/lib/run/reading-steps";
import { recentRuns, runPaperList } from "../src/lib/run/store";
import { runDepsFromEnv } from "../src/lib/run/worker";

const DEFAULT_COUNT = 2;

/** Fetch and read the top K papers of the run, then print what the Reader produced. */
async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const count = Number(arg("count") ?? DEFAULT_COUNT);
  const db = await getDb();
  const runId = arg("run") ?? (await recentRuns(db, 20)).find((r) => r.status === "done")?.id;
  if (!runId) throw new Error("No finished run. Start one first (scripts/run.ts).");
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  const profiles = run.profiles as ThemeProfile[];
  const deps = runDepsFromEnv(db, loadEnv());
  const perPaper = Math.max(...profiles.map((p) => estimateReadUsd(buildReaderSystem(p).length, READER.maxChars)));
  console.log(`Mode ${deps.runner.mode}; run ${runId}; reading the top ${count}; Claude at most $${(perPaper * count).toFixed(2)}`);

  const before = await runSpendUsd(db, runId);
  const noop = async () => {};
  const started = Date.now();
  console.log("fetch:", JSON.stringify(await stepFetch(db, { id: runId, topN: count }, deps.fulltext!, noop)));
  console.log("read:", JSON.stringify(await stepRead(db, { id: runId, topN: count, profiles }, deps.runner, noop)));
  console.log(`${Math.round((Date.now() - started) / 1000)}s; Claude $${((await runSpendUsd(db, runId)) - before).toFixed(4)}; month so far $${(await budgetSummary(db)).spentUsd.toFixed(2)}`);

  for (const p of (await runPaperList(db, runId)).slice(0, count)) {
    const a = (await getAnalysis(db, p.paperId))?.analysis;
    const file = await fulltextFile(db, p.paperId);
    console.log(`\n#${p.rank} ${p.paper.title.slice(0, 90)}`);
    console.log(`   text: ${file ? `${file.source}, ${file.pageCount} pages` : "none"}${p.note ? ` · note: ${p.note}` : ""}`);
    if (!a) continue;
    console.log(`   basis ${a.basis}; pages read ${a.pagesRead ?? "-"}; findings ${a.keyFindings.length}; limitations ${a.limitations.length}; dropped ${a.droppedClaims}; gaps ${a.matchedGaps.join(" | ") || "-"}`);
    console.log(`   summary: ${a.summary[0]?.slice(0, 240)}…`);
    for (const f of a.keyFindings.slice(0, 2)) console.log(`   - ${f.finding.slice(0, 140)}${f.page !== null ? ` [p. ${f.page}]` : ""}${f.quote ? ` “${f.quote.slice(0, 100)}”` : ""}`);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : "failed");
    process.exitCode = 1;
  })
  .finally(() => closeDb());
