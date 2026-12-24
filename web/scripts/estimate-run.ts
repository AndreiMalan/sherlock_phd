/**
 * CLI: show what a run would cost, without running it.
 * Usage (from web/): npx tsx --env-file=.env.local scripts/estimate-run.ts [urbanism|orchestration|both]
 */
import { budgetSummary } from "../src/lib/budget/budget";
import { loadEnv } from "../src/lib/config/env";
import { RUN_DEFAULTS } from "../src/lib/config/models";
import { RUN_LIMITS } from "../src/lib/config/run";
import { THEME_IDS, type ThemeId } from "../src/lib/config/themes";
import { closeDb, getDb } from "../src/lib/db/client";
import { estimateRun } from "../src/lib/run/orchestrator";
import { activeSources } from "../src/lib/sources/registry";

/** Print the estimate and the budget it would draw on. */
async function main() {
  const arg = process.argv[2] ?? "urbanism";
  const themes: ThemeId[] = arg === "both" ? [...THEME_IDS] : [arg as ThemeId];
  const db = await getDb();
  const year = new Date().getFullYear();
  const input = { themes, fromYear: year - RUN_LIMITS.defaultYears + 1, toYear: year, topN: RUN_DEFAULTS.papersPerRun };
  const est = await estimateRun(db, input, activeSources(loadEnv()).sources.length);
  const budget = await budgetSummary(db);
  console.log(`${themes.join(" + ")}: ${est.queries} queries, OpenAlex ~$${est.openAlexUsd.toFixed(3)}, Claude at most $${est.claudeUsd.toFixed(2)}`);
  console.log(`Budget: $${budget.spentUsd.toFixed(2)} of $${budget.monthlyBudgetUsd} this month; per-run cap $${budget.runCapUsd}`);
}

main().finally(() => closeDb());
