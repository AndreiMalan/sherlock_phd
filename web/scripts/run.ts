/**
 * CLI: start (or resume) a run, the same as the Run button on Home, and print its result.
 * Usage (from web/):
 *   npx tsx --env-file=.env.local scripts/run.ts [urbanism|orchestration|both] [fromYear] [toYear] [topN]
 *   npx tsx --env-file=.env.local scripts/run.ts --resume=<runId>
 * Live mode calls Claude (Screener, Haiku) and spends from the budget; the estimate is printed first.
 */
import { budgetSummary, runSpendUsd } from "../src/lib/budget/budget";
import { loadEnv } from "../src/lib/config/env";
import { RUN_DEFAULTS } from "../src/lib/config/models";
import { RUN_LIMITS } from "../src/lib/config/run";
import { THEME_IDS, type ThemeId } from "../src/lib/config/themes";
import { closeDb, getDb } from "../src/lib/db/client";
import { advanceRun, createRun, estimateRun } from "../src/lib/run/orchestrator";
import { getRun, runPaperList } from "../src/lib/run/store";
import { runDepsFromEnv } from "../src/lib/run/worker";

/** Create or resume the run, advance it to the end, and print the top N. */
async function main() {
  const args = process.argv.slice(2);
  const resume = args.find((a) => a.startsWith("--resume="))?.split("=")[1];
  const db = await getDb();
  const deps = runDepsFromEnv(db, loadEnv());
  let runId = resume;
  if (!runId) {
    const year = new Date().getFullYear();
    const themes: ThemeId[] = (args[0] ?? "both") === "both" ? [...THEME_IDS] : [args[0] as ThemeId];
    const input = {
      themes,
      fromYear: Number(args[1] ?? year - RUN_LIMITS.defaultYears + 1),
      toYear: Number(args[2] ?? year),
      topN: Number(args[3] ?? RUN_DEFAULTS.papersPerRun),
    };
    const est = await estimateRun(db, input, deps.sources.length);
    console.log(`Mode ${deps.runner.mode}; ${est.queries} queries; Claude at most $${est.claudeUsd.toFixed(2)}`);
    runId = await createRun(db, input, deps);
  }
  console.log(`Run ${runId}`);
  const started = Date.now();
  const status = await advanceRun(db, runId, deps);
  const run = (await getRun(db, runId))!;
  console.log(`Status: ${status} after ${Math.round((Date.now() - started) / 1000)}s${run.message ? ` (${run.message})` : ""}`);
  console.log(`Stats: ${JSON.stringify(run.stats)}`);
  console.log(`Claude cost of this run: $${(await runSpendUsd(db, runId)).toFixed(4)}; month so far $${(await budgetSummary(db)).spentUsd.toFixed(2)}`);
  if (status !== "done") return;
  for (const p of (await runPaperList(db, runId)).slice(0, run.topN)) {
    const j = p.journal?.bestAisQuartile ?? "—";
    console.log(`#${p.rank} ${p.total} [rel ${p.relevance} · ${j}] ${p.paper.title.slice(0, 100)} (${p.paper.year}, ${p.paper.venue ?? "?"})`);
    console.log(`     ${p.reason}`);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
